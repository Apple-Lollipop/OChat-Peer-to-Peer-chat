//! Password-protected roots and authenticated encrypted SQLite records.
use crate::settings::Settings;
use anyhow::{Context, Result, ensure};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chacha20poly1305::{
    XChaCha20Poly1305, XNonce,
    aead::{Aead, KeyInit, Payload},
};
use fs2::FileExt;
use hkdf::Hkdf;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use sha2::Sha256;
use std::{
    collections::BTreeSet,
    fs::{self, File, OpenOptions},
    path::{Path, PathBuf},
    sync::Mutex,
};
use subtle::ConstantTimeEq;
use uuid::Uuid;
use zeroize::Zeroizing;

const MAX_BACKUP: u64 = 256 * 1024 * 1024;
const LEGACY_BACKUP_RECORDS: usize = 100_000;
const MAX_BACKUP_CLEAR: usize = (MAX_BACKUP * 3 / 4 - 4096) as usize;
const SCAN_BATCH: usize = 512;
#[path = "vault_blobs.rs"]
mod vault_blobs;
#[path = "vault_history.rs"]
mod vault_history;
#[cfg(test)]
#[path = "vault_history_bench.rs"]
mod vault_history_bench;
#[path = "vault_media.rs"]
mod vault_media;
#[path = "vault_recovery.rs"]
mod vault_recovery;
#[cfg(test)]
#[path = "vault_volume_tests.rs"]
mod vault_volume_tests;
#[derive(Serialize, Deserialize)]
struct Header {
    version: u8,
    profile: Uuid,
    salt: [u8; 16],
    nonce: [u8; 24],
    wrapped: Vec<u8>,
}

#[cfg(test)]
mod index_tests {
    use super::*;
    #[test]
    fn startup_purges_room_tombstones_together_and_keeps_unrelated_objects() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let (vault, _) = Vault::create(temp.path(), "Sample", "temporary account password")?;
        let [a, b, keep] = [Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4()];
        let mut layout = crate::settings::ConversationLayout::default();
        for id in [a, b, keep] {
            layout.order.push(id);
            layout.pinned.push(id);
            for name in [
                format!("history/{id}/entry"),
                format!("room_image_detail/{id}"),
                format!("read/{id}"),
                format!("emojis/bank/{id}"),
            ] {
                vault.put(&name, &id)?;
            }
        }
        vault.put("profile/conversations", &layout)?;
        vault.put(&format!("forgotten_room/{a}"), &a)?;
        vault.prune_unused_images()?;
        let removed = [a, b].into();
        for _ in 0..2 {
            vault.purge_removed_rooms(&removed)?;
            for prefix in ["history/", "room_image_detail/", "read/", "emojis/bank/"] {
                assert_eq!(vault.list::<Uuid>(prefix)?, vec![keep]);
            }
            assert_eq!(vault.list::<Uuid>("forgotten_room/")?, vec![a]);
            let saved = vault
                .get::<crate::settings::ConversationLayout>("profile/conversations")?
                .unwrap();
            assert_eq!(saved.order, vec![keep]);
            assert_eq!(saved.pinned, vec![keep]);
        }
        Ok(())
    }
    #[test]
    fn prefix_reads_skip_unrelated_payloads_and_follow_writes_deletes_and_rollback() {
        let temp = tempfile::tempdir().unwrap();
        let (vault, _) =
            Vault::create(&temp.path().join("account"), "Test", "testing password 123").unwrap();
        vault.put("history/one", &1u32).unwrap();
        vault.put("image/large", &"x".repeat(1024 * 1024)).unwrap();
        assert_eq!(vault.list::<u32>("history/").unwrap(), vec![1]);
        // A prefix read must not decrypt or deserialize another namespace.
        let id = vault.storage_id("image/large");
        vault
            .db
            .lock()
            .unwrap()
            .execute(
                "UPDATE objects SET data=?1 WHERE id=?2",
                params![vec![0u8; 32], id.as_slice()],
            )
            .unwrap();
        assert_eq!(vault.list::<u32>("history/").unwrap(), vec![1]);
        assert!(vault.get::<String>("image/large").is_err());
        vault.put("history/two", &2u32).unwrap();
        {
            let mut db = vault.db.lock().unwrap();
            let tx = db.transaction().unwrap();
            vault.put_in(&tx, "history/rolled-back", &3u32).unwrap();
            vault.delete_record_in(&tx, "history/one").unwrap();
            tx.rollback().unwrap();
        }
        assert_eq!(vault.list::<u32>("history/").unwrap(), vec![1, 2]);
        vault
            .delete_record_in(&vault.db.lock().unwrap(), "history/one")
            .unwrap();
        assert_eq!(vault.list::<u32>("history/").unwrap(), vec![2]);
    }
}
#[derive(Clone, Serialize, Deserialize)]
struct Object {
    key: String,
    value: serde_json::Value,
}
#[derive(Serialize, Deserialize)]
struct Backup {
    version: u8,
    profile: Uuid,
    salt: [u8; 32],
    nonce: [u8; 24],
    data: String,
}

// v3 uses the same JSON envelope, JSON array of records and single authenticated
// ciphertext as v2. A separate derivation context binds the larger record policy
// to this format. v1 and v2 share the original derivation context by design.
fn backup_domain(version: u8) -> Result<&'static [u8]> {
    match version {
        1 | 2 => Ok(b"ochat/v2/backup"),
        3 => Ok(b"ochat/v3/backup"),
        _ => anyhow::bail!("Unsupported backup version"),
    }
}

fn portable_key(key: &str) -> bool {
    ![
        "transfer/",
        "send_file/",
        "received_media/",
        "desktop_download/",
        "desktop_transfer/",
    ]
    .iter()
    .any(|prefix| key.starts_with(prefix))
}

#[derive(Debug)]
struct BackupTooLarge;
impl std::fmt::Display for BackupTooLarge {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(
            "Account is too large for the 256 MiB encrypted backup format. No data was exported.",
        )
    }
}
impl std::error::Error for BackupTooLarge {}

fn write_archive(path: &Path, write: impl FnOnce(&mut File) -> Result<()>) -> Result<()> {
    let mut temporary =
        tempfile::NamedTempFile::new_in(path.parent().context("Invalid backup location")?)?;
    write(temporary.as_file_mut())?;
    temporary.as_file().sync_all()?;
    temporary
        .persist_noclobber(path)
        .map_err(|error| error.error)?;
    Ok(())
}

// Only names are cached. For transactional writes consult SQLite after commit
// or rollback, so deleted keys cannot accumulate or hide rolled-back data.
#[derive(Default)]
struct RecordIndex {
    keys: BTreeSet<String>,
    changed: BTreeSet<String>,
}

pub struct Vault {
    root: Zeroizing<[u8; 32]>,
    key: Zeroizing<[u8; 32]>,
    profile: Uuid,
    directory: PathBuf,
    db: Mutex<Connection>,
    // Logical record names are indexed only in unlocked memory, never on disk.
    index: Mutex<Option<RecordIndex>>,
    history_index: Mutex<Option<vault_history::HistoryIndex>>,
    _lock: File,
}

fn derive(root: &[u8; 32], salt: &[u8], purpose: &[u8]) -> [u8; 32] {
    let mut key = [0; 32];
    Hkdf::<Sha256>::new(Some(salt), root)
        .expand(purpose, &mut key)
        .expect("fixed HKDF output length");
    key
}
fn password_key(password: &str, salt: &[u8]) -> Result<Zeroizing<[u8; 32]>> {
    let mut key = Zeroizing::new([0; 32]);
    Argon2::new(
        Algorithm::Argon2id,
        Version::V0x13,
        Params::new(65536, 3, 1, Some(32))
            .map_err(|_| anyhow::anyhow!("Invalid password parameters"))?,
    )
    .hash_password_into(password.as_bytes(), salt, &mut *key)
    .map_err(|_| anyhow::anyhow!("Password derivation failed"))?;
    Ok(key)
}
fn encrypt(key: &[u8; 32], nonce: &[u8; 24], aad: &[u8], bytes: &[u8]) -> Result<Vec<u8>> {
    XChaCha20Poly1305::new_from_slice(key)
        .unwrap()
        .encrypt(&XNonce::from(*nonce), Payload { msg: bytes, aad })
        .map_err(|_| anyhow::anyhow!("Encryption failed"))
}
fn decrypt(
    key: &[u8; 32],
    nonce: &[u8; 24],
    aad: &[u8],
    bytes: &[u8],
) -> Result<Zeroizing<Vec<u8>>> {
    XChaCha20Poly1305::new_from_slice(key)
        .unwrap()
        .decrypt(&XNonce::from(*nonce), Payload { msg: bytes, aad })
        .map(Zeroizing::new)
        .map_err(|_| anyhow::anyhow!("Incorrect password or key, or damaged encrypted data"))
}
fn parse_recovery_key(recovery: &str) -> Result<Zeroizing<[u8; 32]>> {
    ensure!(recovery.len() <= 256, "Invalid recovery key length");
    let body = recovery
        .trim()
        .strip_prefix("ochat-recovery1:")
        .context("Invalid recovery key format")?;
    let (encoded, checksum) = body.split_once('.').context("Invalid recovery key")?;
    let bytes = Zeroizing::new(
        URL_SAFE_NO_PAD
            .decode(encoded)
            .context("Invalid recovery key")?,
    );
    let root = Zeroizing::new(
        <[u8; 32]>::try_from(bytes.as_slice()).context("Invalid recovery key length")?,
    );
    ensure!(
        blake3::hash(&*root).to_hex()[..8] == *checksum,
        "Recovery key checksum does not match"
    );
    Ok(root)
}
fn password_valid(password: &str) -> Result<()> {
    ensure!(
        password.chars().count() >= 12 && password.len() <= 1024,
        "Use a password of at least 12 characters (maximum 1024 bytes)"
    );
    Ok(())
}
// Read from the same opened file that is measured and cap the stream as well:
// metadata alone is insufficient if a selected file grows while being read.
fn read_bounded(path: &Path, maximum: u64) -> Result<Vec<u8>> {
    use std::io::Read;
    let file = File::open(path)?;
    let metadata = file.metadata()?;
    ensure!(
        metadata.is_file(),
        "Choose a regular encrypted account file"
    );
    ensure!(
        metadata.len() <= maximum,
        "Encrypted account file exceeds its size limit"
    );
    let mut bytes = Vec::new();
    file.take(maximum + 1).read_to_end(&mut bytes)?;
    ensure!(
        bytes.len() as u64 <= maximum,
        "Encrypted account file exceeds its size limit"
    );
    Ok(bytes)
}
fn read_header(directory: &Path) -> Result<Header> {
    let header: Header =
        serde_json::from_slice(&read_bounded(&directory.join("profile.json"), 4095)?)?;
    ensure!(
        header.version == 1 && header.wrapped.len() == 48,
        "Unsupported or damaged account"
    );
    Ok(header)
}
fn write_private(path: &Path, bytes: &[u8]) -> Result<()> {
    use std::io::Write;
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    Ok(())
}
fn guard_path(directory: &Path) -> Result<PathBuf> {
    let parent = directory.parent().context("Invalid account directory")?;
    let name = directory.file_name().context("Invalid account directory")?;
    Ok(parent.join(format!(
        ".ochat-lock-{}",
        blake3::hash(name.as_encoded_bytes()).to_hex()
    )))
}
// A crash can land between the two directory renames of a replacement.
// Only an explicit journal AND both intact sibling profiles identify this
// window. After installation the stage no longer exists, so even a stale
// journal can never undo an intentional account reset.
fn interrupted_import(directory: &Path) -> Option<PathBuf> {
    if directory.try_exists().ok()? {
        return None;
    }
    let marker = guard_path(directory).ok()?.with_extension("import");
    if !fs::symlink_metadata(&marker).ok()?.is_file() {
        return None;
    }
    let id = Uuid::from_slice(&read_bounded(&marker, 16).ok()?).ok()?;
    let parent = directory.parent()?;
    let stage = parent.join(format!(".ochat-import-{id}"));
    let previous = parent.join(format!(".ochat-previous-{id}"));
    for candidate in [&stage, &previous] {
        if !fs::symlink_metadata(candidate).ok()?.is_dir()
            || !fs::symlink_metadata(candidate.join("vault.sqlite"))
                .ok()?
                .is_file()
            || !fs::symlink_metadata(candidate.join("profile.json"))
                .ok()?
                .is_file()
        {
            return None;
        }
        read_header(candidate).ok()?;
    }
    Some(previous)
}
fn lock_profile(directory: &Path) -> Result<File> {
    let path = guard_path(directory)?;
    fs::create_dir_all(path.parent().unwrap())?;
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(path)?;
    file.try_lock_exclusive().context("This account is already open in another Ochat process. Lock it before importing or unlocking elsewhere")?;
    if let Some(previous) = interrupted_import(directory) {
        fs::rename(previous, directory)
            .context("Could not recover the interrupted account import")?;
        // The abandoned staging profile is left untouched for inspection.
        let _ = fs::remove_file(guard_path(directory)?.with_extension("import"));
    }
    Ok(file)
}

impl Vault {
    pub fn directory(&self) -> &Path {
        &self.directory
    }
    pub fn exists(directory: &Path) -> bool {
        directory.join("profile.json").exists() || interrupted_import(directory).is_some()
    }
    pub fn create(directory: &Path, name: &str, password: &str) -> Result<(Self, String)> {
        let name = crate::protocol::clean_name(name)?;
        password_valid(password)?;
        ensure!(
            !Self::exists(directory),
            "An account already exists. Unlock it or explicitly replace it with a backup"
        );
        ensure!(
            !directory.exists() || fs::read_dir(directory)?.next().is_none(),
            "Account directory is not empty. Choose an unused profile directory"
        );
        let vault = Self::create_root(directory, rand::random(), Uuid::new_v4(), password)?;
        vault.put("profile/name", &name)?;
        vault.put("profile/settings", &Settings::default())?;
        let recovery = vault.recovery_string();
        Ok((vault, recovery))
    }
    fn create_root(
        directory: &Path,
        root: [u8; 32],
        profile: Uuid,
        password: &str,
    ) -> Result<Self> {
        password_valid(password)?;
        let lock = lock_profile(directory)?;
        fs::create_dir_all(directory)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(directory, fs::Permissions::from_mode(0o700))?;
        }
        let salt: [u8; 16] = rand::random();
        let nonce: [u8; 24] = rand::random();
        let key = password_key(password, &salt)?;
        let wrapped = encrypt(&key, &nonce, profile.as_bytes(), &root)?;
        let header = Header {
            version: 1,
            profile,
            salt,
            nonce,
            wrapped,
        };
        write_private(
            &directory.join("profile.json"),
            &serde_json::to_vec(&header)?,
        )?;
        Self::open_root(directory, root, profile, lock)
    }
    fn open_root(directory: &Path, root: [u8; 32], profile: Uuid, lock: File) -> Result<Self> {
        let key = Zeroizing::new(derive(&root, profile.as_bytes(), b"ochat/v2/vault"));
        let db = Connection::open(directory.join("vault.sqlite"))?;
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS objects(id BLOB PRIMARY KEY, nonce BLOB NOT NULL, data BLOB NOT NULL); CREATE TABLE IF NOT EXISTS blobs(id BLOB PRIMARY KEY, nonce BLOB NOT NULL, data BLOB NOT NULL);")?;
        Ok(Self {
            root: Zeroizing::new(root),
            key,
            profile,
            directory: directory.into(),
            db: Mutex::new(db),
            index: Mutex::new(None),
            history_index: Mutex::new(None),
            _lock: lock,
        })
    }
    pub fn unlock(directory: &Path, password: &str) -> Result<Self> {
        ensure!(password.len() <= 1024, "Password is too long");
        let lock = lock_profile(directory)?;
        let header = read_header(directory)?;
        let key = password_key(password, &header.salt)?;
        let root = decrypt(
            &key,
            &header.nonce,
            header.profile.as_bytes(),
            &header.wrapped,
        )?;
        ensure!(
            directory.join("vault.sqlite").exists(),
            "Encrypted account data is missing"
        );
        Self::open_root(directory, root.as_slice().try_into()?, header.profile, lock)
    }
    pub fn identity(&self) -> iroh::SecretKey {
        iroh::SecretKey::from_bytes(&derive(&self.root, b"", b"ochat/v2/identity"))
    }
    fn recovery_string(&self) -> String {
        let encoded = URL_SAFE_NO_PAD.encode(&*self.root);
        let checksum = blake3::hash(&*self.root).to_hex();
        format!("ochat-recovery1:{encoded}.{}", &checksum[..8])
    }
    pub fn reveal_key(&self, password: &str) -> Result<String> {
        ensure!(password.len() <= 1024, "Password is too long");
        let header = read_header(&self.directory)?;
        let key = password_key(password, &header.salt)?;
        let restored = decrypt(
            &key,
            &header.nonce,
            header.profile.as_bytes(),
            &header.wrapped,
        )?;
        ensure!(
            bool::from(restored.as_slice().ct_eq(self.root.as_slice())),
            "Account header changed. Lock and unlock the account before revealing the recovery key"
        );
        Ok(self.recovery_string())
    }
    pub fn change_password(&self, old: &str, new: &str) -> Result<()> {
        let _ = self.reveal_key(old)?;
        self.rewrap_password(new)
    }
    fn rewrap_password(&self, new: &str) -> Result<()> {
        password_valid(new)?;
        let salt: [u8; 16] = rand::random();
        let nonce: [u8; 24] = rand::random();
        let key = password_key(new, &salt)?;
        let wrapped = encrypt(&key, &nonce, self.profile.as_bytes(), &*self.root)?;
        let header = Header {
            version: 1,
            profile: self.profile,
            salt,
            nonce,
            wrapped,
        };
        let temp = self.directory.join(format!(".password-{}", Uuid::new_v4()));
        write_private(&temp, &serde_json::to_vec(&header)?)?;
        if let Err(error) = fs::rename(&temp, self.directory.join("profile.json")) {
            let _ = fs::remove_file(temp);
            return Err(error.into());
        }
        Ok(())
    }
    fn storage_id(&self, key: &str) -> [u8; 32] {
        *blake3::keyed_hash(&self.key, key.as_bytes()).as_bytes()
    }
    fn aad(&self, id: &[u8]) -> Vec<u8> {
        [b"ochat/vault/1".as_slice(), self.profile.as_bytes(), id].concat()
    }
    pub fn put<T: Serialize>(&self, key: &str, value: &T) -> Result<()> {
        self.put_in(&self.db.lock().unwrap(), key, value)
    }
    // Keep an integration's secret in its own encrypted record. A failed
    // second write must not leave the visible preferences half committed.
    pub(crate) fn put_settings_with<T: Serialize>(
        &self,
        settings: &crate::settings::Settings,
        key: &str,
        integration: &T,
    ) -> Result<()> {
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        self.write_object_in(&tx, "profile/settings", settings)?;
        self.write_object_in(&tx, key, integration)?;
        tx.commit()?;
        Ok(())
    }
    fn put_in<T: Serialize>(&self, db: &Connection, key: &str, value: &T) -> Result<()> {
        let object = self.write_object_in(db, key, value)?;
        self.note_history_write(db, &object);
        Ok(())
    }
    // Callers writing several related timeline records can publish their
    // in-memory indexes together once the SQLite transaction has committed.
    fn write_object_in<T: Serialize>(
        &self,
        db: &Connection,
        key: &str,
        value: &T,
    ) -> Result<Object> {
        let object = Object {
            key: key.into(),
            value: serde_json::to_value(value)?,
        };
        let clear = Zeroizing::new(serde_json::to_vec(&object)?);
        let id = self.storage_id(key);
        let nonce: [u8; 24] = rand::random();
        let data = encrypt(&self.key, &nonce, &self.aad(&id), &clear)?;
        db.execute("INSERT INTO objects(id,nonce,data) VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET nonce=excluded.nonce,data=excluded.data", params![id.as_slice(), nonce.as_slice(), data])?;
        self.note_record_change(db, key, true);
        Ok(object)
    }
    fn note_record_change(&self, db: &Connection, key: &str, present: bool) {
        if let Some(index) = self.index.lock().unwrap().as_mut() {
            if !db.is_autocommit() {
                index.changed.insert(key.to_owned());
            } else if present {
                index.keys.insert(key.to_owned());
            } else {
                index.keys.remove(key);
            }
        }
    }
    pub fn get<T: DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        self.get_in(&self.db.lock().unwrap(), key)
    }
    fn get_in<T: DeserializeOwned>(&self, db: &Connection, key: &str) -> Result<Option<T>> {
        let id = self.storage_id(key);
        let mut query = db.prepare_cached("SELECT nonce,data FROM objects WHERE id=?1")?;
        let mut rows = query.query(params![id.as_slice()])?;
        let Some(row) = rows.next()? else {
            return Ok(None);
        };
        let nonce: Vec<u8> = row.get(0)?;
        let data: Vec<u8> = row.get(1)?;
        let clear = decrypt(
            &self.key,
            nonce.as_slice().try_into()?,
            &self.aad(&id),
            &data,
        )?;
        let object: Object = serde_json::from_slice(&clear)?;
        ensure!(object.key == key, "Record identity mismatch");
        Ok(Some(serde_json::from_value(object.value)?))
    }
    pub fn list<T: DeserializeOwned>(&self, prefix: &str) -> Result<Vec<T>> {
        let db = self.db.lock().unwrap();
        let mut cache = self.index.lock().unwrap();
        if cache.is_none() {
            let mut index = RecordIndex::default();
            let mut history = vault_history::HistoryIndex::default();
            self.visit_in(&db, |object| {
                history.observe(&object);
                index.keys.insert(object.key);
                Ok(())
            })?;
            *cache = Some(index);
            *self.history_index.lock().unwrap() = Some(history);
        }
        let index = cache.as_mut().unwrap();
        if !index.changed.is_empty() {
            let mut query = db.prepare_cached("SELECT 1 FROM objects WHERE id=?1")?;
            for key in &index.changed {
                if query.exists(params![self.storage_id(key).as_slice()])? {
                    index.keys.insert(key.clone());
                } else {
                    index.keys.remove(key);
                }
            }
            index.changed.clear();
        }
        let mut result = Vec::new();
        for key in index.keys.range(prefix.to_owned()..) {
            if !key.starts_with(prefix) {
                break;
            }
            if let Some(value) = self.get_in(&db, key)? {
                result.push(value);
            }
        }
        Ok(result)
    }

    // Each cursor seeks directly past the previous rowid. One read transaction
    // pins all batches to the same snapshot, including the final short page.
    fn visit_in(&self, db: &Connection, mut visit: impl FnMut(Object) -> Result<()>) -> Result<()> {
        let snapshot = db
            .is_autocommit()
            .then(|| db.unchecked_transaction())
            .transpose()?;
        let mut after = None;
        loop {
            let sql = if after.is_some() {
                "SELECT rowid,id,nonce,data FROM objects WHERE rowid>?2 ORDER BY rowid LIMIT ?1"
            } else {
                "SELECT rowid,id,nonce,data FROM objects ORDER BY rowid LIMIT ?1"
            };
            let mut query = db.prepare_cached(sql)?;
            let mut rows = if let Some(last) = after {
                query.query(params![SCAN_BATCH as i64, last])?
            } else {
                query.query(params![SCAN_BATCH as i64])?
            };
            let mut count = 0;
            while let Some(row) = rows.next()? {
                after = Some(row.get::<_, i64>(0)?);
                let id = row.get_ref(1)?.as_blob()?;
                let nonce = row.get_ref(2)?.as_blob()?;
                let data = row.get_ref(3)?.as_blob()?;
                let clear = decrypt(&self.key, nonce.try_into()?, &self.aad(id), data)?;
                let object: Object = serde_json::from_slice(&clear)?;
                ensure!(
                    id == self.storage_id(&object.key),
                    "Record identity mismatch"
                );
                visit(object)?;
                count += 1;
            }
            if count < SCAN_BATCH {
                break;
            }
        }
        if let Some(snapshot) = snapshot {
            snapshot.commit()?;
        }
        Ok(())
    }
    pub fn apply_channel_catalogue(
        &self,
        room: Uuid,
        catalogue: &crate::channels::Catalogue,
        deleted: Option<Uuid>,
    ) -> Result<()> {
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        let mut files = Vec::new();
        if let Some(channel) = deleted {
            let default =
                crate::channels::default_channel(room, crate::channels::ChannelKind::Text).id;
            let belongs = |value: &serde_json::Value| {
                value["channel"]
                    .as_str()
                    .or_else(|| value["offer"]["channel"].as_str())
                    .or_else(|| value[0]["channel"].as_str())
                    .and_then(|s| s.parse::<Uuid>().ok())
                    .unwrap_or(default)
                    == channel
            };
            let mut ids = std::collections::HashSet::new();
            let mut keys = Vec::new();
            let mut tools = Vec::new();
            let history = format!("history/{room}/");
            let decisions = format!("file_decisions/{room}/");
            let updates = format!("updates/{room}/");
            let deliveries = format!("delivery/{room}/");
            let send = format!("send_file/{room}/");
            let received = format!("received_media/{room}/");
            let selection = format!("channel_view/{room}");
            let read = format!("read/{channel}");
            let inline = format!("inline/{room}/{channel}/");
            let index = format!("blob-index/{inline}");
            self.visit_in(&tx, |Object { key, value }| {
                if key.starts_with(&history) || key.starts_with(&decisions) {
                    let event = &value["event"];
                    if belongs(event) {
                        if key.starts_with(&history) {
                            if let Some(id) = event["id"]
                                .as_str()
                                .or_else(|| event["offer"]["id"].as_str())
                            {
                                ids.insert(id.to_owned());
                            }
                        }
                        keys.push(key);
                    }
                } else if key.starts_with(&updates) || key.starts_with(&deliveries) {
                    tools.push((key, value["message"]["id"].as_str().map(str::to_owned)));
                } else if key.starts_with(&send) || key.starts_with(&received) {
                    if belongs(&value) {
                        if let Some(context) = value["context"]
                            .as_str()
                            .and_then(|s| s.parse::<Uuid>().ok())
                        {
                            let folder = if key.starts_with(&send) {
                                "file-staging"
                            } else {
                                "received-media"
                            };
                            files.push(
                                self.directory
                                    .join(folder)
                                    .join(room.to_string())
                                    .join(format!("{context}.bin")),
                            );
                        }
                        keys.push(key);
                    }
                } else if key == read
                    || key.starts_with(&inline)
                    || key.starts_with(&index)
                    || (key == selection && value.as_str() == Some(channel.to_string().as_str()))
                {
                    keys.push(key);
                }
                Ok(())
            })?;
            for (key, message) in tools {
                if key.split('/').any(|part| ids.contains(part))
                    || message.is_some_and(|id| ids.contains(&id))
                {
                    keys.push(key);
                }
            }
            if let Some(mut settings) = self.get_in::<Settings>(&tx, "profile/settings")? {
                settings.room_notifications.remove(&channel);
                self.put_in(&tx, "profile/settings", &settings)?;
            }
            for key in keys {
                self.delete_record_in(&tx, &key)?;
            }
        }
        self.put_in(&tx, &format!("channels/{room}"), catalogue)?;
        tx.commit()?;
        for file in files {
            let _ = fs::remove_file(file);
        }
        Ok(())
    }
    pub(crate) fn remove_checkpoint(&self, room: Uuid, peer: &str, id: Uuid) -> Result<()> {
        self.delete_record_in(
            &self.db.lock().unwrap(),
            &format!("transfer/{room}/{peer}/{id}"),
        )
    }
    pub fn delete_prefix(&self, prefix: &str) -> Result<()> {
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        let mut keys = Vec::new();
        self.visit_in(&tx, |object| {
            if object.key.starts_with(prefix) {
                keys.push(object.key);
            }
            Ok(())
        })?;
        for key in keys {
            self.delete_record_in(&tx, &key)?;
        }
        tx.commit()?;
        Ok(())
    }
    pub fn export(&self, path: &Path) -> Result<()> {
        self.export_versioned(path).map(|_| ())
    }
    pub fn export_versioned(&self, path: &Path) -> Result<u8> {
        self.export_bounded(path, MAX_BACKUP_CLEAR)
    }
    fn export_bounded(&self, path: &Path, max_clear: usize) -> Result<u8> {
        // Count only portable records, including the referenced inline images.
        // Never accumulate an unbounded Vec<Object> before checking the limit.
        let mut clear = Zeroizing::new(vec![b'[']);
        let mut count = 0usize;
        self.visit_portable(|object| {
            let item = Zeroizing::new(serde_json::to_vec(&object)?);
            if clear.len().saturating_add(item.len()).saturating_add(2) > max_clear {
                return Err(BackupTooLarge.into());
            }
            if count > 0 {
                clear.push(b',');
            }
            clear.extend_from_slice(&item);
            count += 1;
            Ok(())
        })?;
        clear.push(b']');
        let version = if count > LEGACY_BACKUP_RECORDS { 3 } else { 2 };
        let salt: [u8; 32] = rand::random();
        let nonce = rand::random();
        let key = Zeroizing::new(derive(&self.root, &salt, backup_domain(version)?));
        let ciphertext = encrypt(&key, &nonce, self.profile.as_bytes(), &clear)?;
        drop(clear);
        let data = URL_SAFE_NO_PAD.encode(ciphertext);
        write_archive(path, |file| {
            serde_json::to_writer(
                &mut *file,
                &Backup {
                    version,
                    profile: self.profile,
                    salt,
                    nonce,
                    data,
                },
            )?;
            ensure!(file.metadata()?.len() <= MAX_BACKUP, BackupTooLarge);
            Ok(())
        })?;
        Ok(version)
    }
    fn migration_copy(&self, path: &Path, max_clear: usize) -> Result<()> {
        match self.export_bounded(path, max_clear) {
            Ok(_) => return Ok(()),
            Err(error) if error.is::<BackupTooLarge>() => {}
            Err(error) => return Err(error),
        }
        // A legacy profile can exceed the portable format. Preserve the
        // pre-migration encrypted database and its header locally instead of
        // blocking startup or silently skipping the safety copy.
        let snapshot = tempfile::Builder::new()
            .prefix(".ochat-migration-")
            .tempdir_in(&self.directory)?;
        let db_path = snapshot.path().join("vault.sqlite");
        let db = self.db.lock().unwrap();
        db.execute(
            "VACUUM INTO ?1",
            params![db_path.to_str().context("Invalid local backup path")?],
        )?;
        File::options().write(true).open(db_path)?.sync_all()?;
        let header = read_bounded(&self.directory.join("profile.json"), 4095)?;
        write_private(&snapshot.path().join("profile.json"), &header)?;
        fs::rename(
            snapshot.path(),
            self.directory
                .join(format!("pre-0.10-{}.local", Uuid::new_v4())),
        )?;
        Ok(())
    }
    /// Upgrade only metadata, atomically, after preserving an encrypted safety copy.
    pub fn migrate_channels(&self) -> Result<()> {
        if self.get::<u8>("profile/schema")? == Some(3) {
            return Ok(());
        }
        let rooms = self.list::<crate::network::RoomArchive>("room/")?;
        if !rooms.is_empty() {
            let mut path = self.directory.join("pre-0.10.ochat-backup");
            if path.exists() {
                path = self
                    .directory
                    .join(format!("pre-0.10-{}.ochat-backup", Uuid::new_v4()));
            }
            self.migration_copy(&path, MAX_BACKUP_CLEAR)?;
        }
        let mut values = vec![("profile/schema".to_string(), serde_json::json!(3))];
        let identity = self.identity();
        for archive in rooms.iter().filter(|r| r.invitation.capacity != 2) {
            let room = archive.invitation.room;
            if self
                .get::<crate::channels::Catalogue>(&format!("channels/{room}"))?
                .is_none()
            {
                let mut catalogue = crate::channels::Catalogue::default();
                if let Some(owner) = archive
                    .invitation
                    .ownership
                    .as_ref()
                    .filter(|o| o.owner == identity.public().to_string())
                {
                    for kind in [
                        crate::channels::ChannelKind::Text,
                        crate::channels::ChannelKind::Voice,
                    ] {
                        catalogue
                            .records
                            .push(crate::channels::ChannelRecord::create(
                                &identity,
                                owner.clone(),
                                crate::channels::default_channel(room, kind),
                                1,
                                false,
                            )?);
                    }
                }
                values.push((format!("channels/{room}"), serde_json::to_value(catalogue)?));
            }
            if let Some(mut marker) =
                self.get::<crate::conversations::ReadMarker>(&format!("read/{room}"))?
            {
                marker.room =
                    crate::channels::default_channel(room, crate::channels::ChannelKind::Text).id;
                values.push((
                    format!("read/{}", marker.room),
                    serde_json::to_value(marker)?,
                ));
            }
        }
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        for (key, value) in values {
            self.put_in(&tx, &key, &value)?;
        }
        tx.commit()?;
        Ok(())
    }
    pub fn purge_room(&self, room: Uuid) -> Result<()> {
        self.purge_rooms_inner(&[room].into(), false)
    }
    pub fn forget_room(&self, room: Uuid) -> Result<()> {
        self.purge_rooms_inner(&[room].into(), true)
    }
    pub(crate) fn purge_removed_rooms(
        &self,
        rooms: &std::collections::HashSet<Uuid>,
    ) -> Result<()> {
        self.purge_rooms_inner(rooms, false)
    }
    fn purge_rooms_inner(
        &self,
        rooms: &std::collections::HashSet<Uuid>,
        forget: bool,
    ) -> Result<()> {
        if rooms.is_empty() {
            return Ok(());
        }
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        let layout =
            self.get_in::<crate::settings::ConversationLayout>(&tx, "profile/conversations")?;
        let settings = if forget {
            self.get_in::<Settings>(&tx, "profile/settings")?
        } else {
            None
        };
        // Tombstones persist across launches. Match all of them in one pass,
        // including channel markers that live outside their room namespace.
        let mut exact = std::collections::HashSet::new();
        let mut prefixes = BTreeSet::new();
        let mut read_ids = rooms.clone();
        for &room in rooms {
            for kind in [
                "desktop_transfer",
                "desktop_download",
                "transfer",
                "send_file",
                "received_media",
                "issued_invite",
                "admission",
                "inline",
                "blob-index/inline",
                "updates",
                "delivery",
                "missed_call",
                "history",
                "file_decisions",
            ] {
                prefixes.insert(format!("{kind}/{room}/"));
            }
            prefixes.insert(format!("room_image_detail/{room}"));
            for kind in [
                "room",
                "emojis/bank",
                "room_image",
                "channels",
                "channel_view",
            ] {
                exact.insert(format!("{kind}/{room}"));
            }
            read_ids.insert(
                crate::channels::default_channel(room, crate::channels::ChannelKind::Text).id,
            );
            if let Some(catalogue) =
                self.get_in::<crate::channels::Catalogue>(&tx, &format!("channels/{room}"))?
            {
                read_ids.extend(catalogue.records.iter().map(|r| r.channel.id));
            }
        }
        exact.extend(read_ids.iter().map(|id| format!("read/{id}")));
        let removed = |key: &str| {
            use std::ops::Bound::{Included, Unbounded};
            // None of these prefixes can be a prefix of another.
            exact.contains(key)
                || prefixes
                    .range::<str, _>((Unbounded, Included(key)))
                    .next_back()
                    .is_some_and(|prefix| key.starts_with(prefix))
        };
        fn references(value: &serde_json::Value, hashes: &mut std::collections::HashSet<String>) {
            match value {
                serde_json::Value::Object(fields) => {
                    for (key, value) in fields {
                        if key == "emoji" {
                            if let Some((hash, _)) = value
                                .as_str()
                                .and_then(crate::message_tools::custom_reaction)
                            {
                                hashes.insert(hash.into());
                            }
                        }
                        if key == "hash" || key == "avatar_hash" {
                            if let Some(hash) = value.as_str() {
                                hashes.insert(hash.into());
                            }
                        } else {
                            references(value, hashes);
                        }
                    }
                }
                serde_json::Value::Array(values) => {
                    for value in values {
                        references(value, hashes);
                    }
                }
                _ => {}
            }
        }
        let mut hashes = std::collections::HashSet::new();
        let mut keys = Vec::new();
        let mut assets = Vec::new();
        // A complete, up-to-date index is already available after startup cleanup.
        // No payload needs decrypting if all the rooms and assets are gone.
        let clean = self.index.lock().unwrap().as_ref().is_some_and(|index| {
            index.changed.is_empty()
                && !index
                    .keys
                    .iter()
                    .any(|key| removed(key) || key.starts_with("emojis/asset/"))
        });
        if !clean {
            self.visit_in(&tx, |object| {
                if removed(&object.key) {
                    keys.push(object.key);
                } else if object.key.starts_with("emojis/asset/") {
                    assets.push(object.key);
                } else {
                    references(&object.value, &mut hashes);
                }
                Ok(())
            })?;
        }
        for key in assets {
            if key
                .strip_prefix("emojis/asset/")
                .is_some_and(|hash| !hashes.contains(hash))
            {
                keys.push(key);
            }
        }
        for key in keys {
            self.delete_record_in(&tx, &key)?;
        }
        if let Some(mut layout) = layout {
            let before = layout.clone();
            layout.order.retain(|id| !rooms.contains(id));
            layout.pinned.retain(|id| !rooms.contains(id));
            layout.preferences.retain(|id, _| !rooms.contains(id));
            if layout != before {
                self.put_in(&tx, "profile/conversations", &layout)?;
            }
        }
        if forget {
            for room in rooms {
                self.put_in(&tx, &format!("forgotten_room/{room}"), room)?;
            }
            if let Some(mut settings) = settings {
                settings
                    .room_notifications
                    .retain(|id, _| !read_ids.contains(id));
                self.put_in(&tx, "profile/settings", &settings)?;
            }
        }
        tx.commit()?;
        for room in rooms {
            for folder in ["file-staging", "received-media"] {
                let staging = self.directory.join(folder).join(room.to_string());
                if staging.is_dir() {
                    fs::remove_dir_all(staging)?;
                }
            }
        }
        Ok(())
    }
    pub fn import(
        directory: &Path,
        path: &Path,
        recovery: &str,
        password: &str,
        replace: bool,
    ) -> Result<()> {
        password_valid(password)?;

        let root = parse_recovery_key(recovery)?;
        let backup: Backup = serde_json::from_slice(&read_bounded(path, MAX_BACKUP)?)
            .context("Invalid backup file")?;
        let key = Zeroizing::new(derive(&root, &backup.salt, backup_domain(backup.version)?));
        let ciphertext = URL_SAFE_NO_PAD
            .decode(&backup.data)
            .context("Invalid backup ciphertext")?;
        let clear = decrypt(&key, &backup.nonce, backup.profile.as_bytes(), &ciphertext)?;
        drop(ciphertext);
        drop(backup.data);
        if backup.version == 3 {
            ensure!(clear.len() <= MAX_BACKUP_CLEAR, BackupTooLarge);
        }
        let objects: Vec<Object> = serde_json::from_slice(&clear)?;
        drop(clear);
        ensure!(
            (backup.version == 3 || objects.len() <= LEGACY_BACKUP_RECORDS)
                && objects.iter().any(|o| o.key == "profile/name"),
            "Invalid backup contents"
        );
        let mut keys = std::collections::HashSet::new();
        ensure!(
            objects
                .iter()
                .all(|object| keys.insert(object.key.as_str())),
            "Backup contains duplicate record identities"
        );
        let name: String = serde_json::from_value(
            objects
                .iter()
                .find(|o| o.key == "profile/name")
                .unwrap()
                .value
                .clone(),
        )?;
        crate::protocol::clean_name(&name)?;
        for object in &objects {
            // Backups are portable data, not resumable filesystem capabilities.
            // These records are excluded by export and must not be injected by
            // a separately constructed, otherwise authenticated archive.
            ensure!(
                portable_key(&object.key),
                "Backup contains nonportable file transfer state"
            );
            ensure!(
                object.key.len() <= 512 && object.key.is_ascii(),
                "Invalid backup record"
            );
            if object.key == "profile/conversations" {
                serde_json::from_value::<crate::settings::ConversationLayout>(
                    object.value.clone(),
                )?
                .validate()?;
            }
            if let Some(room) = object.key.strip_prefix("channels/") {
                let room: Uuid = room.parse().context("Invalid channel catalogue identity")?;
                let archive = objects
                    .iter()
                    .find(|o| o.key == format!("room/{room}"))
                    .context("Channel catalogue has no parent room")?;
                let archive: crate::network::RoomArchive =
                    serde_json::from_value(archive.value.clone())?;
                ensure!(
                    archive.invitation.capacity != 2 && archive.invitation.room == room,
                    "Invalid channel catalogue parent"
                );
                let saved: crate::channels::Catalogue =
                    serde_json::from_value(object.value.clone())?;
                let mut catalogue = crate::channels::Catalogue::default();
                let mut ids = std::collections::HashSet::new();
                for record in saved.records {
                    ensure!(ids.insert(record.channel.id), "Duplicate channel record");
                    catalogue.merge(record, room, archive.invitation.ownership.as_ref())?;
                }
            }
            ensure!(
                !object.key.starts_with("blob-index/"),
                "Backup contains an internal image index"
            );
            if object.key == "profile/avatar_detail" || object.key.starts_with("room_image_detail/")
            {
                serde_json::from_value::<crate::photo::PhotoDetail>(object.value.clone())?
                    .data_url()?;
            }
            if object.key.starts_with("inline/") {
                let asset: crate::inline_images::ImageAsset =
                    serde_json::from_value(object.value.clone())?;
                let checked = crate::inline_images::ImageAsset::from_bytes(&asset.bytes()?)?;
                ensure!(
                    checked.hash == asset.hash && checked.data == asset.data,
                    "Backup contains an invalid image"
                );
            }
            if object.key.starts_with("favorite-image/") {
                let asset: crate::inline_images::ImageAsset =
                    serde_json::from_value(object.value.clone())?;
                let bytes = asset.bytes()?;
                crate::inline_images::ImageAsset::from_bytes(&bytes)?;
                ensure!(
                    object.key == format!("favorite-image/{}", asset.hash),
                    "Invalid saved image identity"
                );
            }
            if object.key == "profile/media-library" {
                serde_json::from_value::<crate::media_library::MediaLibrary>(object.value.clone())?
                    .validate()?;
            }
        }
        if let Some(object) = objects.iter().find(|o| o.key == "profile/media-library") {
            let library: crate::media_library::MediaLibrary =
                serde_json::from_value(object.value.clone())?;
            for saved in library.saved_images {
                let asset = objects
                    .iter()
                    .find(|o| o.key == format!("favorite-image/{}", saved.hash))
                    .context("Backup is missing a saved image")?;
                let image: crate::inline_images::ImageAsset =
                    serde_json::from_value(asset.value.clone())?;
                ensure!(
                    image.hash == saved.hash && image.bytes()?.len() as u64 == saved.bytes,
                    "Invalid saved image reference"
                );
            }
        }
        let _target_lock = lock_profile(directory)?;
        let existed = Self::exists(directory);
        ensure!(
            !existed || replace,
            "Confirm replacement of the existing account before importing"
        );
        ensure!(
            existed || !directory.exists() || fs::read_dir(directory)?.next().is_none(),
            "Refusing to replace an unrelated nonempty directory"
        );
        let parent = directory.parent().context("Invalid account directory")?;
        fs::create_dir_all(parent)?;
        let id = Uuid::new_v4();
        let stage = parent.join(format!(".ochat-import-{id}"));
        let previous = parent.join(format!(".ochat-previous-{id}"));
        let marker = guard_path(directory)?.with_extension("import");
        let mut journaled = false;
        let result: Result<()> = (|| {
            let vault = Self::create_root(&stage, *root, backup.profile, password)?;
            {
                let mut db = vault.db.lock().unwrap();
                let tx = db.transaction()?;
                for object in objects.iter().filter(|o| !o.key.starts_with("inline/")) {
                    vault.put_in(&tx, &object.key, &object.value)?;
                }
                tx.commit()?;
            }
            let mut restored_bytes = 0;
            for object in objects.iter().filter(|o| o.key.starts_with("inline/")) {
                vault.put_blob_scoped(
                    &object.key,
                    &object.value,
                    false,
                    Some(&mut restored_bytes),
                )?;
            }
            let mut settings: Settings = vault.get("profile/settings")?.unwrap_or_default();
            settings.audio.input_device = None;
            settings.audio.output_device = None;
            settings.workspace.normalize_legacy_quiet_hours();
            settings.validate()?;
            vault.put("profile/settings", &settings)?;
            drop(vault);
            if directory.exists() {
                if existed {
                    if marker.exists() {
                        // Keep any stale journal for inspection. Never follow its
                        // contents to delete another directory.
                        fs::rename(&marker, parent.join(format!(".ochat-interrupted-{id}")))?;
                    }
                    write_private(&marker, id.as_bytes())?;
                    journaled = true;
                }
                fs::rename(directory, &previous)?;
            }
            if let Err(error) = fs::rename(&stage, directory) {
                if previous.exists() {
                    let _ = fs::rename(&previous, directory);
                }
                return Err(error.into());
            }
            if previous.exists() {
                fs::remove_dir_all(&previous)?;
            }
            Ok(())
        })();
        if journaled && !directory.exists() && previous.exists() {
            // Preserve both directories and the journal if rollback failed.
            return result;
        }
        if journaled {
            let _ = fs::remove_file(&marker);
        }
        if stage.exists() {
            let _ = fs::remove_dir_all(&stage);
        }
        if let Ok(path) = guard_path(&stage) {
            let _ = fs::remove_file(path);
        }
        result
    }
}

#[cfg(test)]
mod security_input_tests {
    use super::*;

    #[test]
    fn bounded_account_reads_reject_oversized_files_and_invalid_headers() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("bounded");
        fs::write(&path, b"12345").unwrap();
        assert_eq!(read_bounded(&path, 5).unwrap(), b"12345");
        assert!(read_bounded(&path, 4).is_err());
        assert!(read_bounded(temp.path(), 5).is_err());
        let directory = temp.path().join("account");
        let (vault, _) = Vault::create(&directory, "Test", "testing password 123").unwrap();
        assert!(vault.reveal_key(&"p".repeat(1025)).is_err());
        let header_path = directory.join("profile.json");
        let original = fs::read(&header_path).unwrap();
        fs::write(&header_path, vec![b' '; 4096]).unwrap();
        assert!(vault.reveal_key("testing password 123").is_err());
        let mut header: Header = serde_json::from_slice(&original).unwrap();
        header.version = 2;
        fs::write(&header_path, serde_json::to_vec(&header).unwrap()).unwrap();
        assert!(vault.reveal_key("testing password 123").is_err());
    }

    #[test]
    fn duplicate_backup_records_are_rejected_before_replacing_an_existing_account() {
        let temp = tempfile::tempdir().unwrap();
        let (source, recovery) =
            Vault::create(&temp.path().join("source"), "Source", "source password 123").unwrap();
        let target = temp.path().join("target");
        let (existing, _) =
            Vault::create(&target, "Keep existing", "existing password 123").unwrap();
        existing
            .put("history/sentinel", &"Keep this encrypted history")
            .unwrap();
        drop(existing);
        let archive = temp.path().join("duplicate.ochat-backup");
        let mut objects = source.backup_objects().unwrap();
        objects.push(Object {
            key: "profile/name".into(),
            value: serde_json::json!("Injected\nname"),
        });
        let salt: [u8; 32] = rand::random();
        let nonce: [u8; 24] = rand::random();
        let key = Zeroizing::new(derive(&source.root, &salt, b"ochat/v2/backup"));
        let clear = Zeroizing::new(serde_json::to_vec(&objects).unwrap());
        let data = URL_SAFE_NO_PAD
            .encode(encrypt(&key, &nonce, source.profile.as_bytes(), &clear).unwrap());
        fs::write(
            &archive,
            serde_json::to_vec(&Backup {
                version: 2,
                profile: source.profile,
                salt,
                nonce,
                data,
            })
            .unwrap(),
        )
        .unwrap();
        let error =
            Vault::import(&target, &archive, &recovery, "replacement password", true).unwrap_err();
        assert!(error.to_string().contains("duplicate record"));
        let existing = Vault::unlock(&target, "existing password 123").unwrap();
        assert_eq!(
            existing.get::<String>("profile/name").unwrap().as_deref(),
            Some("Keep existing")
        );
        assert_eq!(
            existing
                .get::<String>("history/sentinel")
                .unwrap()
                .as_deref(),
            Some("Keep this encrypted history")
        );
    }
    #[test]
    fn backup_cannot_restore_filesystem_transfer_capabilities() {
        let temp = tempfile::tempdir().unwrap();
        let (source, recovery) =
            Vault::create(&temp.path().join("source"), "Source", "source password 123").unwrap();
        let target = temp.path().join("target");
        let (existing, _) =
            Vault::create(&target, "Keep existing", "existing password 123").unwrap();
        existing.put("history/sentinel", &"Unchanged").unwrap();
        drop(existing);
        let archive = temp.path().join("nonportable.ochat-backup");
        for record in [
            "transfer/room/peer/file",
            "send_file/room/file",
            "received_media/room/file/peer",
        ] {
            let mut objects = source.backup_objects().unwrap();
            objects.push(Object {
                key: record.into(),
                value: serde_json::json!({"destination":"external-path"}),
            });
            let salt: [u8; 32] = rand::random();
            let nonce: [u8; 24] = rand::random();
            let key = Zeroizing::new(derive(&source.root, &salt, b"ochat/v2/backup"));
            let clear = Zeroizing::new(serde_json::to_vec(&objects).unwrap());
            let data = URL_SAFE_NO_PAD
                .encode(encrypt(&key, &nonce, source.profile.as_bytes(), &clear).unwrap());
            fs::write(
                &archive,
                serde_json::to_vec(&Backup {
                    version: 2,
                    profile: source.profile,
                    salt,
                    nonce,
                    data,
                })
                .unwrap(),
            )
            .unwrap();
            let error = Vault::import(&target, &archive, &recovery, "replacement password", true)
                .unwrap_err();
            assert!(error.to_string().contains("nonportable file transfer"));
        }
        let existing = Vault::unlock(&target, "existing password 123").unwrap();
        assert_eq!(
            existing.get::<String>("profile/name").unwrap().as_deref(),
            Some("Keep existing")
        );
        assert_eq!(
            existing
                .get::<String>("history/sentinel")
                .unwrap()
                .as_deref(),
            Some("Unchanged")
        );
    }
}

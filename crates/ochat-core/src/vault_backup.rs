//! Version 4 is an authenticated stream of length-prefixed JSON records.
//!
//! The fixed header is the signature (including version), profile UUID and
//! fresh 32-byte salt. Each block is a big-endian u32 plaintext length, then
//! XChaCha20-Poly1305 ciphertext and tag. Its nonce binds the block position
//! and its AAD binds the header and length. An authenticated empty block at
//! EOF is mandatory. Record boundaries need not coincide with block boundaries.
use super::*;
use std::io::{Read, Seek, Write};

const MAGIC: &[u8; 8] = b"OCHAT4\r\n";
const BLOCK: usize = 256 * 1024;
const TAG: usize = 16;
const MAX_RECORD: usize = 32 * 1024 * 1024;
const HEADER: usize = MAGIC.len() + 16 + 32;

#[derive(Debug)]
pub(super) struct RecordTooLarge;
impl std::fmt::Display for RecordTooLarge {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("A single backup record exceeds the 32 MiB safety limit")
    }
}
impl std::error::Error for RecordTooLarge {}

struct Blocks {
    key: Zeroizing<[u8; 32]>,
    header: [u8; HEADER],
    position: u64,
}

impl Blocks {
    fn new(root: &[u8; 32], profile: Uuid, salt: [u8; 32]) -> Self {
        let mut header = [0; HEADER];
        header[..8].copy_from_slice(MAGIC);
        header[8..24].copy_from_slice(profile.as_bytes());
        header[24..].copy_from_slice(&salt);
        Self {
            key: Zeroizing::new(derive(root, &salt, b"ochat/v4/backup")),
            header,
            position: 0,
        }
    }

    fn parameters(&mut self, length: u32) -> Result<([u8; 24], [u8; HEADER + 4])> {
        let mut nonce = [0; 24];
        nonce[..16].copy_from_slice(&self.header[8..24]);
        nonce[16..].copy_from_slice(&self.position.to_be_bytes());
        self.position = self
            .position
            .checked_add(1)
            .context("Backup block counter overflow")?;
        let mut aad = [0; HEADER + 4];
        aad[..HEADER].copy_from_slice(&self.header);
        aad[HEADER..].copy_from_slice(&length.to_be_bytes());
        Ok((nonce, aad))
    }

    fn write(&mut self, file: &mut File, clear: &[u8]) -> Result<()> {
        ensure!(clear.len() <= BLOCK, "Invalid backup block size");
        let length = clear.len() as u32;
        let (nonce, aad) = self.parameters(length)?;
        let sealed = encrypt(&self.key, &nonce, &aad, clear)?;
        file.write_all(&length.to_be_bytes())?;
        file.write_all(&sealed)?;
        Ok(())
    }

    fn read(&mut self, file: &mut File) -> Result<Zeroizing<Vec<u8>>> {
        let mut bytes = [0; 4];
        file.read_exact(&mut bytes)
            .context("Missing backup block or end marker")?;
        let length = u32::from_be_bytes(bytes);
        ensure!(length as usize <= BLOCK, "Invalid backup block size");
        let (nonce, aad) = self.parameters(length)?;
        let mut sealed = vec![0; length as usize + TAG];
        file.read_exact(&mut sealed)
            .context("Truncated backup block")?;
        let plain = decrypt(&self.key, &nonce, &aad, &sealed)?;
        if plain.is_empty() {
            ensure!(
                file.read(&mut [0])? == 0,
                "Trailing bytes after backup end marker"
            );
        }
        Ok(plain)
    }
}

pub(super) fn write_stream(vault: &Vault, file: &mut File) -> Result<()> {
    let mut blocks = Blocks::new(&vault.root, vault.profile, rand::random());
    file.write_all(&blocks.header)?;
    let mut plain = Zeroizing::new(Vec::with_capacity(BLOCK));
    vault.visit_portable(|object| {
        let record = Zeroizing::new(serde_json::to_vec(&object)?);
        ensure!(record.len() <= MAX_RECORD, RecordTooLarge);
        let len = (record.len() as u32).to_be_bytes();
        for mut bytes in [len.as_slice(), record.as_slice()] {
            while !bytes.is_empty() {
                let take = bytes.len().min(BLOCK - plain.len());
                plain.extend_from_slice(&bytes[..take]);
                bytes = &bytes[take..];
                if plain.len() == BLOCK {
                    blocks.write(file, &plain)?;
                    plain.clear();
                }
            }
        }
        Ok(())
    })?;
    if !plain.is_empty() {
        blocks.write(file, &plain)?;
    }
    blocks.write(file, &[])
}

struct Stream {
    file: File,
    blocks: Blocks,
    plain: Zeroizing<Vec<u8>>,
    offset: usize,
}

impl Stream {
    fn available(&mut self) -> Result<bool> {
        if self.offset == self.plain.len() && !self.plain.is_empty() {
            self.plain = self.blocks.read(&mut self.file)?;
            self.offset = 0;
        }
        Ok(!self.plain.is_empty())
    }

    fn fill(&mut self, mut output: &mut [u8]) -> Result<()> {
        while !output.is_empty() {
            ensure!(self.available()?, "Incomplete backup record");
            let take = output.len().min(self.plain.len() - self.offset);
            output[..take].copy_from_slice(&self.plain[self.offset..self.offset + take]);
            self.offset += take;
            output = &mut output[take..];
        }
        Ok(())
    }

    fn next_record(&mut self) -> Result<Option<Object>> {
        if !self.available()? {
            return Ok(None);
        }
        let mut len = [0; 4];
        self.fill(&mut len)?;
        let size = u32::from_be_bytes(len) as usize;
        ensure!(
            (1..=MAX_RECORD).contains(&size),
            "Invalid backup record length"
        );
        let mut bytes = Zeroizing::new(vec![0; size]);
        self.fill(&mut bytes)?;
        Ok(Some(
            serde_json::from_slice(&bytes).context("Invalid backup record")?,
        ))
    }
}

enum Source {
    Legacy(std::vec::IntoIter<Object>),
    Stream(Stream),
}

pub(super) struct Archive {
    pub(super) profile: Uuid,
    source: Source,
}

impl Archive {
    pub(super) fn open(path: &Path, root: &[u8; 32]) -> Result<Self> {
        let mut file = File::open(path)?;
        ensure!(
            file.metadata()?.is_file(),
            "Choose a regular encrypted account file"
        );
        let mut magic = [0; 8];
        file.read_exact(&mut magic).context("Invalid backup file")?;
        if &magic == MAGIC {
            let mut profile = [0; 16];
            let mut salt = [0; 32];
            file.read_exact(&mut profile)?;
            file.read_exact(&mut salt)?;
            let profile = Uuid::from_bytes(profile);
            let mut blocks = Blocks::new(root, profile, salt);
            // Authenticate the profile and recovery key before creating a stage.
            let plain = blocks.read(&mut file)?;
            return Ok(Self {
                profile,
                source: Source::Stream(Stream {
                    file,
                    blocks,
                    plain,
                    offset: 0,
                }),
            });
        }
        file.rewind()?;
        let backup: Backup = serde_json::from_slice(&read_bounded_file(file, MAX_BACKUP)?)
            .context("Invalid backup file")?;
        let key = Zeroizing::new(derive(root, &backup.salt, backup_domain(backup.version)?));
        let ciphertext = URL_SAFE_NO_PAD
            .decode(&backup.data)
            .context("Invalid backup ciphertext")?;
        drop(backup.data);
        let clear = decrypt(&key, &backup.nonce, backup.profile.as_bytes(), &ciphertext)?;
        drop(ciphertext);
        if backup.version == 3 {
            ensure!(clear.len() <= MAX_BACKUP_CLEAR, BackupTooLarge);
        }
        let mut objects: Vec<Object> = serde_json::from_slice(&clear)?;
        drop(clear);
        ensure!(
            backup.version == 3 || objects.len() <= LEGACY_BACKUP_RECORDS,
            "Invalid backup contents"
        );
        // Legacy JSON archives accept records in any order. v4 writers always
        // emit inline images after the room metadata needed to restore them.
        objects.sort_by_key(|object| object.key.starts_with("inline/"));
        Ok(Self {
            profile: backup.profile,
            source: Source::Legacy(objects.into_iter()),
        })
    }

    fn next(&mut self) -> Result<Option<Object>> {
        let object = match &mut self.source {
            Source::Legacy(records) => records.next(),
            Source::Stream(stream) => stream.next_record()?,
        };
        if let Some(record) = &object {
            ensure!(
                record.key.len() <= 512 && record.key.is_ascii(),
                "Invalid backup record"
            );
            ensure!(
                portable_key(&record.key),
                "Backup contains nonportable file transfer state"
            );
            ensure!(
                !record.key.starts_with("blob-index/"),
                "Backup contains an internal image index"
            );
        }
        Ok(object)
    }

    /// The stage is a fresh, encrypted database isolated from the live profile.
    /// Its own keyed row IDs detect duplicates without retaining all record keys.
    pub(super) fn restore(mut self, vault: &Vault) -> Result<()> {
        let mut next = self.next()?;
        let mut catalogues = false;
        {
            let mut db = vault.db.lock().unwrap();
            let mut tx = db.transaction()?;
            let mut count = 0usize;
            while let Some(record) = next.take_if(|r| !r.key.starts_with("inline/")) {
                unique(vault, &tx, &record.key)?;
                validate_metadata(&record)?;
                catalogues |= record.key.starts_with("channels/");
                vault.put_in(&tx, &record.key, &record.value)?;
                count += 1;
                // Keep the staging WAL bounded even when restoring large favorites.
                if count >= SCAN_BATCH || record.key.starts_with("favorite-image/") {
                    tx.commit()?;
                    tx = db.transaction()?;
                    count = 0;
                }
                next = self.next()?;
            }
            tx.commit()?;
        }
        let name: String = vault
            .get("profile/name")?
            .context("Invalid backup contents")?;
        crate::protocol::clean_name(&name)?;
        if catalogues {
            let db = vault.db.lock().unwrap();
            vault.visit_in(&db, |record| validate_catalogue(vault, &db, record))?;
        }
        if let Some(library) =
            vault.get::<crate::media_library::MediaLibrary>("profile/media-library")?
        {
            library.validate()?;
            for saved in library.saved_images {
                let image: crate::inline_images::ImageAsset = vault
                    .get(&format!("favorite-image/{}", saved.hash))?
                    .context("Backup is missing a saved image")?;
                ensure!(
                    image.hash == saved.hash && image.bytes()?.len() as u64 == saved.bytes,
                    "Invalid saved image reference"
                );
            }
        }
        let mut restored_bytes = 0;
        while let Some(record) = next {
            ensure!(
                record.key.starts_with("inline/"),
                "Invalid backup record order"
            );
            unique(
                vault,
                &vault.db.lock().unwrap(),
                &format!("blob-index/{}", record.key),
            )?;
            let asset: crate::inline_images::ImageAsset = serde_json::from_value(record.value)?;
            let checked = crate::inline_images::ImageAsset::from_bytes(&asset.bytes()?)?;
            ensure!(
                checked.hash == asset.hash && checked.data == asset.data,
                "Backup contains an invalid image"
            );
            drop(checked);
            vault.put_blob_scoped(&record.key, &asset, false, Some(&mut restored_bytes))?;
            next = self.next()?;
        }
        Ok(())
    }
}

fn unique(vault: &Vault, db: &Connection, key: &str) -> Result<()> {
    let mut exists = db.prepare_cached("SELECT 1 FROM objects WHERE id=?1")?;
    ensure!(
        !exists.exists(params![vault.storage_id(key).as_slice()])?,
        "Backup contains duplicate record identities"
    );
    Ok(())
}

fn validate_metadata(record: &Object) -> Result<()> {
    if record.key == "profile/conversations" {
        serde_json::from_value::<crate::settings::ConversationLayout>(record.value.clone())?
            .validate()?;
    }
    if record.key == "profile/avatar_detail" || record.key.starts_with("room_image_detail/") {
        serde_json::from_value::<crate::photo::PhotoDetail>(record.value.clone())?.data_url()?;
    }
    if record.key.starts_with("favorite-image/") {
        let asset: crate::inline_images::ImageAsset = serde_json::from_value(record.value.clone())?;
        let bytes = asset.bytes()?;
        crate::inline_images::ImageAsset::from_bytes(&bytes)?;
        ensure!(
            record.key == format!("favorite-image/{}", asset.hash),
            "Invalid saved image identity"
        );
    }
    Ok(())
}

fn validate_catalogue(vault: &Vault, db: &Connection, record: Object) -> Result<()> {
    if let Some(room) = record.key.strip_prefix("channels/") {
        let room: Uuid = room.parse().context("Invalid channel catalogue identity")?;
        let archive: crate::network::RoomArchive = vault
            .get_in(db, &format!("room/{room}"))?
            .context("Channel catalogue has no parent room")?;
        ensure!(
            archive.invitation.capacity != 2 && archive.invitation.room == room,
            "Invalid channel catalogue parent"
        );
        let saved: crate::channels::Catalogue = serde_json::from_value(record.value)?;
        let mut catalogue = crate::channels::Catalogue::default();
        let mut ids = std::collections::HashSet::new();
        for entry in saved.records {
            ensure!(ids.insert(entry.channel.id), "Duplicate channel record");
            catalogue.merge(entry, room, archive.invitation.ownership.as_ref())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn v4_authenticates_order_lengths_identity_and_exact_end_before_replacement() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let path = temp.path().join("archive.ochat-backup");
        let password = "streaming backup test";
        let (source, recovery) = Vault::create(&temp.path().join("source"), "Source", password)?;
        source.put("fixture/payload", &"X".repeat(BLOCK * 3))?;
        assert_eq!(source.export_with_threshold(&path, 4_096)?, 4);
        let original = fs::read(&path)?;
        let frame = 4 + BLOCK + TAG;
        let check = |bytes: &[u8]| -> Result<()> {
            fs::write(&path, bytes)?;
            let mut reader = Archive::open(&path, &source.root)?;
            while reader.next()?.is_some() {}
            Ok(())
        };
        check(&original)?;
        assert!(Archive::open(&path, &[0; 32]).is_err());
        for offset in [
            8,
            24,
            HEADER,
            HEADER + 8,
            HEADER + frame + BLOCK,
            original.len() - 1,
        ] {
            let mut bytes = original.clone();
            bytes[offset] ^= 0x80;
            assert!(check(&bytes).is_err());
        }
        let mut reordered = original.clone();
        reordered[HEADER..HEADER + 2 * frame].rotate_left(frame);
        assert!(check(&reordered).is_err());
        let mut duplicated = original.clone();
        duplicated.copy_within(HEADER..HEADER + frame, HEADER + frame);
        assert!(check(&duplicated).is_err());
        let mut trailing = original.clone();
        trailing.push(0);
        assert!(check(&trailing).is_err());
        assert!(check(&original[..HEADER + frame]).is_err());
        assert!(check(&original[..original.len() - 1]).is_err());
        // Even a perfectly aligned truncation at a record boundary cannot
        // replace an existing account without the authenticated final block.
        assert!(check(&original[..original.len() - TAG - 4]).is_err());
        let target = temp.path().join("target");
        let (previous, _) = Vault::create(&target, "Keep", password)?;
        previous.put("fixture/sentinel", &42)?;
        drop(previous);
        assert!(Vault::import(&target, &path, &recovery, password, true).is_err());
        assert_eq!(
            Vault::unlock(&target, password)?.get::<u32>("fixture/sentinel")?,
            Some(42)
        );
        assert!(temp.path().read_dir()?.all(|entry| {
            !entry
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with(".ochat-import-")
        }));
        Ok(())
    }
}

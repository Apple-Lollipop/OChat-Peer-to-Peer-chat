//! Large ciphertext rows live apart from metadata, keeping history scans small.
use super::*;
#[derive(Serialize, Deserialize)]
pub(super) struct BlobIndex {
    key: String,
    bytes: usize,
    #[serde(default)]
    raw_bytes: Option<u64>,
}
// Store the decoded size in new indexes. Legacy indexes only contain the
// length of the data URL. Read the original payload lazily, without rewriting it.
fn image_bytes(data: &str) -> u64 {
    let payload = data.split_once(',').map_or(data, |(_, encoded)| encoded);
    (payload.trim_end_matches('=').len() as u64 * 3) / 4
}
impl BlobIndex {
    pub(super) fn usage(&self, vault: &Vault, db: &Connection) -> Result<(Uuid, u64)> {
        let room = self
            .key
            .split('/')
            .nth(1)
            .context("Invalid image index")?
            .parse()?;
        let bytes = match self.raw_bytes {
            Some(size) => size,
            None => {
                let Some((nonce, data)) = vault.read_blob_in(db, &self.key)? else {
                    // A legacy dangling reference can be downloaded again. Do
                    // not mask failed authentication of an existing payload.
                    return Ok((room, 0));
                };
                let asset: crate::inline_images::ImageAsset =
                    vault.decode_blob(&self.key, &nonce, &data)?;
                image_bytes(&asset.data)
            }
        };
        Ok((room, bytes))
    }
}
pub(super) fn image_reference(object: &Object) -> Option<String> {
    if !object.key.starts_with("history/") {
        return None;
    }
    let hash = object.value["event"]["text"]
        .as_str()?
        .strip_prefix(crate::inline_images::PREFIX)?;
    if !crate::emoji::valid_hash(hash) {
        return None;
    }
    let room = object.value["room"].as_str()?;
    let scope = object.value["event"]["channel"]
        .as_str()
        .unwrap_or("direct");
    Some(format!("inline/{room}/{scope}/{hash}"))
}

impl Vault {
    pub fn get_blob<T: DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        let row = self.read_blob_in(&self.db.lock().unwrap(), key)?;
        row.map(|(nonce, data)| self.decode_blob(key, &nonce, &data))
            .transpose()
    }
    pub(super) fn read_blob_in(
        &self,
        db: &Connection,
        key: &str,
    ) -> Result<Option<(Vec<u8>, Vec<u8>)>> {
        use rusqlite::OptionalExtension;
        let id = self.storage_id(&format!("blob/{key}"));
        let mut query = db.prepare_cached("SELECT nonce,data FROM blobs WHERE id=?1")?;
        Ok(query
            .query_row(params![id.as_slice()], |row| Ok((row.get(0)?, row.get(1)?)))
            .optional()?)
    }
    pub(super) fn decode_blob<T: DeserializeOwned>(
        &self,
        key: &str,
        nonce: &[u8],
        data: &[u8],
    ) -> Result<T> {
        let id = self.storage_id(&format!("blob/{key}"));
        let clear = decrypt(&self.key, nonce.try_into()?, &self.aad(&id), data)?;
        let object: Object = serde_json::from_slice(&clear)?;
        ensure!(object.key == key, "Image record identity mismatch");
        Ok(serde_json::from_value(object.value)?)
    }
    pub fn put_blob<T: Serialize>(&self, key: &str, value: &T) -> Result<()> {
        self.put_blob_scoped(key, value, false, None)
    }
    pub fn put_referenced_blob<T: Serialize>(&self, key: &str, value: &T) -> Result<()> {
        self.put_blob_scoped(key, value, true, None)
    }
    // The optional running size is used only while restoring unique keys into
    // a newly created, empty staging database.
    pub(super) fn put_blob_scoped<T: Serialize>(
        &self,
        key: &str,
        value: &T,
        reference: bool,
        restored_bytes: Option<&mut usize>,
    ) -> Result<()> {
        let parts: Vec<_> = key.split('/').collect();
        ensure!(
            parts.len() == 4 && parts[0] == "inline" && crate::emoji::valid_hash(parts[3]),
            "Invalid image record"
        );
        let room = parts[1].parse::<Uuid>()?;
        let channel = if parts[2] == "direct" {
            None
        } else {
            Some(parts[2].parse::<Uuid>()?)
        };
        let value = serde_json::to_value(value)?;
        let url = value["data"].as_str().context("Invalid image payload")?;
        let size = url.len();
        let raw_bytes = image_bytes(url);
        ensure!(
            size <= crate::inline_images::MAX_IMAGE * 4 / 3 + 128 && value["hash"] == parts[3],
            "Invalid image payload"
        );
        let object = Object {
            key: key.into(),
            value,
        };
        let clear = Zeroizing::new(serde_json::to_vec(&object)?);
        let id = self.storage_id(&format!("blob/{key}"));
        let nonce: [u8; 24] = rand::random();
        // Large serialization and AEAD work must not hold the database or voice locks.
        let data = encrypt(&self.key, &nonce, &self.aad(&id), &clear)?;
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        let parent = self
            .get_in::<crate::network::RoomArchive>(&tx, &format!("room/{room}"))?
            .context("Conversation was removed")?;
        ensure!(
            (parent.invitation.capacity == 2) == channel.is_none(),
            "Image belongs to a different conversation type"
        );
        if let Some(channel) = channel {
            let catalogue = self
                .get_in::<crate::channels::Catalogue>(&tx, &format!("channels/{room}"))?
                .unwrap_or_default();
            let record = catalogue.records.iter().find(|r| r.channel.id == channel);
            ensure!(
                record
                    .map(|r| !r.deleted && r.channel.kind == crate::channels::ChannelKind::Text)
                    .unwrap_or(
                        channel
                            == crate::channels::default_channel(
                                room,
                                crate::channels::ChannelKind::Text
                            )
                            .id
                    ),
                "Text channel was removed"
            );
        }
        ensure!(
            !reference || self.has_image_reference(&tx, key)?,
            "Image message was removed"
        );
        let index_key = format!("blob-index/{key}");
        let previous = self
            .get_in::<BlobIndex>(&tx, &index_key)?
            .map(|index| index.usage(self, &tx))
            .transpose()?
            .map(|(_, size)| size);
        if restored_bytes.is_none() {
            self.check_image_quota(&tx, raw_bytes.saturating_sub(previous.unwrap_or(0)))?;
        }
        tx.execute("INSERT INTO blobs(id,nonce,data) VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET nonce=excluded.nonce,data=excluded.data",params![id.as_slice(),nonce.as_slice(),data])?;
        self.put_in(
            &tx,
            &index_key,
            &BlobIndex {
                key: key.into(),
                bytes: size,
                raw_bytes: Some(raw_bytes),
            },
        )?;
        tx.commit()?;
        if let Some(total) = restored_bytes {
            *total = total.saturating_add(size);
        }
        if let Some(usage) = self.image_usage.lock().unwrap().as_mut() {
            usage.record(room, previous, raw_bytes);
        }
        Ok(())
    }
    pub(super) fn delete_record_in(&self, db: &Connection, key: &str) -> Result<()> {
        let inline = key.strip_prefix("blob-index/");
        if inline.is_some() {
            // Recompute after the transaction (it may still roll back).
            *self.image_usage.lock().unwrap() = None;
        }
        if let Some(key) = inline.or_else(|| key.starts_with("favorite-image/").then_some(key)) {
            let id = self.storage_id(&format!("blob/{key}"));
            db.execute("DELETE FROM blobs WHERE id=?1", params![id.as_slice()])?;
        }
        db.execute(
            "DELETE FROM objects WHERE id=?1",
            params![self.storage_id(key).as_slice()],
        )?;
        self.note_history_delete(key);
        self.note_record_change(db, key, false);
        Ok(())
    }
    // Metadata and referenced image contents must come from the same
    // transaction, even if a conversation is being changed concurrently.
    pub(super) fn visit_portable(&self, mut visit: impl FnMut(Object) -> Result<()>) -> Result<()> {
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        let mut references = std::collections::HashSet::new();
        let mut images = Vec::new();
        self.visit_in(&tx, |mut object| {
            if let Some(key) = object.key.strip_prefix("blob-index/") {
                images.push(key.to_owned());
            } else if portable_key(&object.key) {
                self.resolve_favorite(&tx, &mut object)?;
                if let Some(key) = image_reference(&object) {
                    references.insert(key);
                }
                visit(object)?;
            }
            Ok(())
        })?;
        for key in images {
            if references.contains(&key) {
                let (nonce, data) = self
                    .read_blob_in(&tx, &key)?
                    .context("A stored image is missing; the backup was not exported")?;
                let value = self.decode_blob(&key, &nonce, &data)?;
                visit(Object { key, value })?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    #[cfg(test)]
    pub(super) fn backup_objects(&self) -> Result<Vec<Object>> {
        let mut objects = Vec::new();
        self.visit_portable(|object| {
            objects.push(object);
            Ok(())
        })?;
        Ok(objects)
    }

    pub fn prune_unused_images(&self) -> Result<()> {
        self.prune_images(None)
    }
    pub fn prune_inline_image(&self, room: Uuid, channel: Option<Uuid>, hash: &str) -> Result<()> {
        let key = format!(
            "inline/{room}/{}/{hash}",
            channel
                .map(|id| id.to_string())
                .unwrap_or_else(|| "direct".into())
        );
        self.prune_images(Some(&key))
    }
    fn prune_images(&self, only: Option<&str>) -> Result<()> {
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        // Startup already authenticates every metadata row. Build only missing
        // indexes here, without holding their mutexes across deletes or commit.
        let mut records =
            (only.is_none() && self.index.lock().unwrap().is_none()).then(RecordIndex::default);
        let mut history = (only.is_none() && self.history_index.lock().unwrap().is_none())
            .then(vault_history::HistoryIndex::default);
        let mut references = std::collections::HashSet::new();
        let mut images = Vec::new();
        self.visit_in(&tx, |object| {
            if let Some(key) = object.key.strip_prefix("blob-index/") {
                if only.is_none_or(|target| target == key) {
                    images.push(key.to_owned());
                }
            } else if let Some(key) = image_reference(&object) {
                if only.is_none_or(|target| target == key) {
                    references.insert(key);
                }
            }
            if let Some(index) = &mut history {
                index.observe(&object);
            }
            if let Some(index) = &mut records {
                index.keys.insert(object.key);
            }
            Ok(())
        })?;
        images.retain(|key| !references.contains(key));
        for key in &mut images {
            key.insert_str(0, "blob-index/");
            self.delete_record_in(&tx, key)?;
        }
        tx.commit()?;
        // The database mutex still excludes concurrent readers and writers.
        if only.is_none() {
            let mut cached = self.index.lock().unwrap();
            if records.is_some() {
                *cached = records;
            }
            if let Some(index) = cached.as_mut() {
                for key in images {
                    index.keys.remove(&key);
                    index.changed.remove(&key);
                }
            }
            if history.is_some() {
                *self.history_index.lock().unwrap() = history;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
#[test]
fn startup_pruning_publishes_only_committed_indexes_and_reuses_them() -> Result<()> {
    use crate::{Invitation, network::RoomArchive};
    use serde_json::{Value, json};

    let temp = tempfile::tempdir()?;
    let (vault, _) = Vault::create(temp.path(), "Sample", "temporary test account")?;
    let room = Uuid::new_v4();
    let identity = vault.identity().public();
    let invitation = Invitation {
        version: 2,
        room,
        name: "Test conversation".into(),
        capacity: 2,
        secret: [7; 32],
        endpoint: iroh::EndpointAddr::new(identity),
        ownership: None,
    };
    vault.put(
        &format!("room/{room}"),
        &RoomArchive {
            departed: Default::default(),
            invitation,
            members: Vec::new(),
        },
    )?;
    let kept = "a".repeat(64);
    let orphan = "b".repeat(64);
    let image = |hash: &str| format!("inline/{room}/direct/{hash}");
    for hash in [&kept, &orphan] {
        vault.put_blob(&image(hash), &json!({"hash":hash, "data":"AA"}))?;
    }
    let id = Uuid::new_v4();
    vault.put(
        &format!("history/{room}/{identity}/{id}"),
        &json!({"room":room,"timestamp":1,"event":{
            "type":"message","room":room,"peer":identity.to_string(),
            "id":id,"text":format!("ochat-image:{kept}")
        }}),
    )?;
    vault.prune_inline_image(room, None, &kept)?;
    assert!(vault.index.lock().unwrap().is_none());
    assert!(vault.history_index.lock().unwrap().is_none());

    // Both DELETEs succeed, but a deferred foreign key fails at COMMIT.
    vault.db.lock().unwrap().execute_batch(
        "PRAGMA foreign_keys=ON;
         CREATE TEMP TABLE parent(id INTEGER PRIMARY KEY);
         CREATE TEMP TABLE child(id INTEGER REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED);
         CREATE TEMP TRIGGER fail_prune AFTER DELETE ON main.objects
         BEGIN INSERT INTO child VALUES (1); END;",
    )?;
    assert!(vault.prune_unused_images().is_err());
    assert!(vault.index.lock().unwrap().is_none());
    assert!(vault.history_index.lock().unwrap().is_none());
    assert!(vault.get_blob::<Value>(&image(&orphan))?.is_some());
    vault
        .db
        .lock()
        .unwrap()
        .execute_batch("DROP TRIGGER temp.fail_prune")?;
    vault.prune_unused_images()?;
    assert!(vault.get_blob::<Value>(&image(&orphan))?.is_none());
    assert!(vault.get_blob::<Value>(&image(&kept))?.is_some());
    {
        let cached = vault.index.lock().unwrap();
        let index = cached.as_ref().unwrap();
        assert!(index.keys.contains(&format!("blob-index/{}", image(&kept))));
        assert!(
            !index
                .keys
                .contains(&format!("blob-index/{}", image(&orphan)))
        );
        assert!(index.changed.is_empty());
    }
    assert!(vault.history_index.lock().unwrap().is_some());

    // A second full scan would encounter the unrelated damaged record.
    vault.db.lock().unwrap().execute(
        "UPDATE objects SET data=zeroblob(32) WHERE id=?1",
        params![vault.storage_id("profile/settings").as_slice()],
    )?;
    assert!(vault.get::<Settings>("profile/settings").is_err());
    assert_eq!(vault.list::<BlobIndex>("blob-index/")?.len(), 1);
    let page = vault.timeline_page(room, None, &Default::default())?;
    assert_eq!(page.entries.len(), 1);
    assert_eq!(page.entries[0].event["id"], id.to_string());
    Ok(())
}

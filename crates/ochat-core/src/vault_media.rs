use super::*;
use crate::{
    inline_images::ImageAsset,
    media_library::{MediaLibrary, SavedImage},
};

// Old vaults stored the full ImageAsset object here. New metadata carries
// only this encrypted marker. Its authenticated key selects the payload.
const FAVORITE_BLOB: &str = "favorite-blob-v1";

impl Vault {
    pub(super) fn put_favorite_in<T: Serialize>(
        &self,
        db: &Connection,
        key: &str,
        value: &T,
    ) -> Result<()> {
        // Saving through the library and restoring archives already have a
        // transaction. Plain Vault::put must also publish both rows together.
        let tx = db
            .is_autocommit()
            .then(|| db.unchecked_transaction())
            .transpose()?;
        let id = self.storage_id(&format!("blob/{key}"));
        let nonce: [u8; 24] = rand::random();
        let object = Object {
            key: key.to_owned(),
            value: serde_json::to_value(value)?,
        };
        let clear = Zeroizing::new(serde_json::to_vec(&object)?);
        let data = encrypt(&self.key, &nonce, &self.aad(&id), &clear)?;
        db.execute(
            "INSERT INTO blobs(id,nonce,data) VALUES(?1,?2,?3)
             ON CONFLICT(id) DO UPDATE SET nonce=excluded.nonce,data=excluded.data",
            params![id.as_slice(), nonce.as_slice(), data],
        )?;
        self.write_object_in(db, key, &FAVORITE_BLOB)?;
        if let Some(tx) = tx {
            tx.commit()?;
        }
        Ok(())
    }

    // History and index scans never call this. Targeted reads and portable
    // backups expose the original ImageAsset for both storage layouts.
    pub(super) fn resolve_favorite(&self, db: &Connection, object: &mut Object) -> Result<()> {
        if object.key.starts_with("favorite-image/") && object.value == FAVORITE_BLOB {
            let (nonce, data) = self
                .read_blob_in(db, &object.key)?
                .context("A saved image is missing")?;
            object.value = self.decode_blob(&object.key, &nonce, &data)?;
        }
        Ok(())
    }

    pub fn set_saved_image(
        &self,
        hash: &str,
        name: &str,
        asset: Option<ImageAsset>,
    ) -> Result<MediaLibrary> {
        ensure!(crate::emoji::valid_hash(hash), "Invalid image identity");
        let bytes = if let Some(asset) = &asset {
            let bytes = asset.bytes()?;
            ensure!(asset.hash == hash, "Image fingerprint mismatch");
            ImageAsset::from_bytes(&bytes)?;
            Some(bytes.len() as u64)
        } else {
            None
        };
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        let mut library: MediaLibrary = self
            .get_in(&tx, "profile/media-library")?
            .unwrap_or_default();
        if let Some(size) = bytes {
            let previous = library
                .saved_images
                .iter()
                .find(|image| image.hash == hash)
                .map_or(0, |image| image.bytes);
            self.check_image_quota(&tx, size.saturating_sub(previous))?;
        }
        library.saved_images.retain(|image| image.hash != hash);
        let key = format!("favorite-image/{hash}");
        if let Some(asset) = asset {
            library.saved_images.insert(
                0,
                SavedImage {
                    hash: hash.into(),
                    name: name.into(),
                    bytes: bytes.unwrap(),
                },
            );
            library.validate()?;
            self.put_in(&tx, &key, &asset)?;
        } else {
            self.delete_record_in(&tx, &key)?;
        }
        self.put_in(&tx, "profile/media-library", &library)?;
        tx.commit()?;
        Ok(library)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn image(red: u8) -> Result<ImageAsset> {
        let image = image::RgbaImage::from_pixel(32, 32, image::Rgba([red, 120, 180, 255]));
        let mut bytes = std::io::Cursor::new(Vec::new());
        image.write_to(&mut bytes, image::ImageFormat::Png)?;
        ImageAsset::from_bytes(bytes.get_ref())
    }

    #[test]
    fn mixed_favorites_keep_legacy_rows_and_restore_as_compact_metadata() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let password = "saved image password";
        let (vault, recovery) = Vault::create(&temp.path().join("source"), "Mixed", password)?;
        let old = image(1)?;
        let new = image(2)?;
        let old_key = format!("favorite-image/{}", old.hash);
        let new_key = format!("favorite-image/{}", new.hash);
        // Recreate the original objects-only storage and library entry.
        vault.write_object_in(&vault.db.lock().unwrap(), &old_key, &old)?;
        let mut library = MediaLibrary::default();
        library.saved_images.push(SavedImage {
            hash: old.hash.clone(),
            name: "Old".into(),
            bytes: old.bytes()?.len() as u64,
        });
        vault.put("profile/media-library", &library)?;
        vault.set_saved_image(&new.hash, "New", Some(new.clone()))?;
        vault.prune_unused_images()?;
        assert_eq!(vault.list::<ImageAsset>("favorite-image/")?.len(), 2);
        assert!(vault.get_blob::<ImageAsset>(&old_key)?.is_none());
        let archive = temp.path().join("mixed.ochat-backup");
        assert_eq!(vault.export_with_threshold(&archive, 0)?, 4);
        let target = temp.path().join("target");
        Vault::import(&target, &archive, &recovery, password, false)?;
        let restored = Vault::unlock(&target, password)?;
        let mut markers = 0;
        restored.visit_in(&restored.db.lock().unwrap(), |object| {
            if object.key.starts_with("favorite-image/") {
                assert_eq!(object.value, FAVORITE_BLOB);
                markers += 1;
            }
            Ok(())
        })?;
        assert_eq!(markers, 2);
        for (key, original) in [(&old_key, &old), (&new_key, &new)] {
            assert_eq!(
                restored.get::<ImageAsset>(key)?.unwrap().data,
                original.data
            );
            assert_eq!(
                restored.get_blob::<ImageAsset>(key)?.unwrap().data,
                original.data
            );
        }
        restored.set_saved_image(&new.hash, "", None)?;
        assert!(restored.get_blob::<ImageAsset>(&new_key)?.is_none());
        assert_eq!(
            restored.get::<ImageAsset>(&old_key)?.unwrap().data,
            old.data
        );
        Ok(())
    }

    #[test]
    fn favorite_writes_roll_back_and_missing_payloads_never_export() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let (vault, _) = Vault::create(temp.path(), "Failure", "saved image password")?;
        let asset = image(7)?;
        let key = format!("favorite-image/{}", asset.hash);
        vault.db.lock().unwrap().execute_batch(
            "CREATE TEMP TRIGGER fail_marker BEFORE INSERT ON objects
             BEGIN SELECT RAISE(ABORT, 'marker failed'); END;",
        )?;
        assert!(vault.put(&key, &asset).is_err());
        assert!(vault.get_blob::<ImageAsset>(&key)?.is_none());
        vault
            .db
            .lock()
            .unwrap()
            .execute_batch("DROP TRIGGER fail_marker;")?;
        vault.set_saved_image(&asset.hash, "Saved", Some(asset.clone()))?;
        vault.db.lock().unwrap().execute("DELETE FROM blobs", [])?;
        assert!(vault.get::<ImageAsset>(&key).is_err());
        let archive = temp.path().join("missing.ochat-backup");
        assert!(vault.export(&archive).is_err());
        assert!(!archive.exists());
        Ok(())
    }

    #[test]
    fn saved_images_are_deduplicated_private_and_survive_room_removal_and_backup() {
        let temp = tempfile::tempdir().unwrap();
        let (vault, key) = Vault::create(
            &temp.path().join("source"),
            "Saved images",
            "saved image password",
        )
        .unwrap();
        let asset = image(90).unwrap();
        let hash = asset.hash.clone();
        vault
            .set_saved_image(&hash, "From a friend", Some(asset.clone()))
            .unwrap();
        let library = vault
            .set_saved_image(&hash, "From a friend", Some(asset.clone()))
            .unwrap();
        assert_eq!(library.saved_images.len(), 1);
        assert!(
            vault
                .set_saved_image(&"a".repeat(64), "Wrong identity", Some(asset.clone()))
                .is_err()
        );
        vault.purge_room(Uuid::new_v4()).unwrap();
        assert!(
            vault
                .get::<ImageAsset>(&format!("favorite-image/{hash}"))
                .unwrap()
                .is_some()
        );
        let archive = temp.path().join("saved.ochat-backup");
        assert_eq!(vault.export_versioned(&archive).unwrap(), 2);
        Vault::import(
            &temp.path().join("target"),
            &archive,
            &key,
            "replacement password",
            false,
        )
        .unwrap();
        let restored = Vault::unlock(&temp.path().join("target"), "replacement password").unwrap();
        assert_eq!(
            restored
                .get::<ImageAsset>(&format!("favorite-image/{hash}"))
                .unwrap()
                .unwrap()
                .bytes()
                .unwrap(),
            asset.bytes().unwrap()
        );
        let library = restored.set_saved_image(&hash, "", None).unwrap();
        assert!(library.saved_images.is_empty());
        assert!(
            restored
                .get::<ImageAsset>(&format!("favorite-image/{hash}"))
                .unwrap()
                .is_none()
        );
    }
}

use super::*;
use crate::{Invitation, inline_images::ImageAsset};
use serde_json::json;
use std::io::Cursor;

const PASSWORD: &str = "temporary storage account";

fn room(vault: &Vault, name: &str) -> Result<Uuid> {
    let room = Uuid::new_v4();
    let invitation = Invitation {
        version: 2,
        room,
        name: name.into(),
        capacity: 2,
        secret: [7; 32],
        endpoint: iroh::EndpointAddr::new(vault.identity().public()),
        ownership: None,
    };
    vault.put(
        &format!("room/{room}"),
        &json!({"invitation":invitation,"members":[]}),
    )?;
    Ok(room)
}

fn message(vault: &Vault, room: Uuid, asset: &ImageAsset) -> Result<String> {
    let id = Uuid::new_v4();
    let author = vault.identity().public().to_string();
    vault.put(
        &format!("history/{room}/{author}/{id}"),
        &json!({
            "room":room,"timestamp":1,"event":{"type":"message","room":room,
            "peer":author,"id":id,"text":format!("ochat-image:{}",asset.hash)}
        }),
    )?;
    Ok(format!("inline/{room}/direct/{}", asset.hash))
}

fn sample(n: u8) -> Result<ImageAsset> {
    let mut buffer = Cursor::new(Vec::new());
    image::RgbaImage::from_pixel(8, 8, image::Rgba([n, 3, 7, 255]))
        .write_to(&mut buffer, image::ImageFormat::Png)?;
    ImageAsset::from_bytes(buffer.get_ref())
}

#[test]
fn legacy_size_and_local_limit_survive_reopening_without_changing_history() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let (vault, recovery) = Vault::create(&temp.path().join("source"), "Older", PASSWORD)?;
    let first = room(&vault, "Group A")?;
    let second = room(&vault, "Group B")?;
    let image = sample(10)?;
    let len = image.bytes()?.len() as u64;
    let key = message(&vault, first, &image)?;
    vault.put_referenced_blob(&key, &image)?;
    // Exactly the shape written by versions with a 128 MiB cap.
    vault.put(
        &format!("blob-index/{key}"),
        &json!({"key":key,"bytes":image.data.len()}),
    )?;
    assert_eq!(vault.storage_status()?.quota_bytes, None);
    assert!(vault.set_storage_quota(Some(0)).is_err());
    assert!(vault.set_storage_quota(Some(MIB + 1)).is_err());
    assert!(vault.set_storage_quota(Some(1 << 53)).is_err());
    vault.set_storage_quota(Some(MIB))?;
    drop(vault);
    let vault = Vault::unlock(&temp.path().join("source"), PASSWORD)?;
    vault.prune_unused_images()?;
    let status = vault.storage_status()?;
    assert_eq!(status.quota_bytes, Some(MIB));
    assert_eq!(status.image_bytes, len);
    assert_eq!(
        (
            status.rooms.len(),
            status.rooms[0].room,
            status.rooms[0].count
        ),
        (2, first, 1)
    );
    vault.put_referenced_blob(&key, &image)?;
    vault.put_referenced_blob(&message(&vault, second, &image)?, &image)?;
    vault.set_saved_image(&image.hash, "Star", Some(image.clone()))?;
    vault.set_saved_image(&image.hash, "Renamed", Some(image.clone()))?;
    assert_eq!(vault.storage_status()?.used_bytes, len * 3);
    let path = temp.path().join("copy.ochat-backup");
    vault.export(&path)?;
    let target = temp.path().join("target");
    Vault::import(&target, &path, &recovery, PASSWORD, false)?;
    let restored = Vault::unlock(&target, PASSWORD)?;
    assert_eq!(restored.storage_status()?.quota_bytes, None);
    assert_eq!(restored.storage_status()?.used_bytes, 3 * len);
    assert_eq!(
        restored.get_blob::<ImageAsset>(&key)?.unwrap().bytes()?,
        image.bytes()?
    );
    vault.purge_room(second)?;
    assert_eq!(vault.storage_status()?.used_bytes, 2 * len);
    vault.set_saved_image(&image.hash, "", None)?;
    assert_eq!(vault.storage_status()?.used_bytes, len);
    assert_eq!(vault.set_storage_quota(None)?.quota_bytes, None);
    Ok(())
}

#[test]
fn retry_can_repair_a_legacy_index_and_deletion_keeps_independent_copies() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let (vault, _) = Vault::create(temp.path(), "Retry", PASSWORD)?;
    let one = room(&vault, "One")?;
    let two = room(&vault, "Two")?;
    let image = sample(88)?;
    let size = image.bytes()?.len() as u64;
    let key = message(&vault, one, &image)?;
    let other = message(&vault, two, &image)?;
    vault.put(
        &format!("blob-index/{key}"),
        &json!({"key":key, "bytes":image.data.len()}),
    )?;
    assert_eq!(vault.storage_status()?.used_bytes, 0);
    vault.put_referenced_blob(&key, &image)?;
    vault.put_referenced_blob(&other, &image)?;
    vault.set_saved_image(&image.hash, "Star", Some(image.clone()))?;
    assert_eq!(vault.storage_status()?.used_bytes, size * 3);
    {
        let mut db = vault.db.lock().unwrap();
        let tx = db.transaction()?;
        vault.delete_record_in(&tx, &format!("blob-index/{key}"))?;
        tx.rollback()?;
    }
    assert_eq!(vault.storage_status()?.used_bytes, size * 3);
    vault.delete_prefixes(&[
        &format!("history/{one}/"),
        &format!("blob-index/inline/{one}/"),
    ])?;
    assert!(vault.get_blob::<ImageAsset>(&key)?.is_none());
    assert!(vault.put_referenced_blob(&key, &image).is_err());
    assert_eq!(
        vault.get_blob::<ImageAsset>(&other)?.unwrap().hash,
        image.hash
    );
    assert_eq!(vault.storage_status()?.used_bytes, size * 2);
    assert_eq!(vault.storage_status()?.favorite_count, 1);
    Ok(())
}

#[test]
fn quota_checks_are_atomic_and_a_lower_limit_never_removes_data() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let (vault, _) = Vault::create(temp.path(), "Capacity", PASSWORD)?;
    let room = room(&vault, "Shared")?;
    vault.set_storage_quota(Some(MIB))?;
    // Synthetic rows exercise accounting independently of PNG decoding.
    let assets = [1u8, 2].map(|n| ImageAsset {
        hash: format!("{n:064x}"),
        data: format!("data:image/png;base64,{}", "a".repeat(4 * 200_000)),
    });
    let keys = [
        message(&vault, room, &assets[0])?,
        message(&vault, room, &assets[1])?,
    ];
    let results = std::thread::scope(|s| {
        let a = s.spawn(|| vault.put_referenced_blob(&keys[0], &assets[0]));
        let b = s.spawn(|| vault.put_referenced_blob(&keys[1], &assets[1]));
        [a.join().unwrap(), b.join().unwrap()]
    });
    assert_eq!(results.iter().filter(|v| v.is_ok()).count(), 1);
    let blocked = results.iter().position(|v| v.is_err()).unwrap();
    assert!(
        results[blocked]
            .as_ref()
            .unwrap_err()
            .to_string()
            .contains("Image quota")
    );
    assert_eq!(vault.storage_status()?.used_bytes, 600_000);
    assert!(vault.get_blob::<ImageAsset>(&keys[blocked])?.is_none());
    vault.set_storage_quota(None)?;
    vault.put_referenced_blob(&keys[blocked], &assets[blocked])?;
    assert_eq!(vault.set_storage_quota(Some(MIB))?.used_bytes, 1_200_000);
    vault.put_referenced_blob(&keys[blocked], &assets[blocked])?;
    let image = sample(2)?;
    assert!(
        vault
            .set_saved_image(&image.hash, "New", Some(image.clone()))
            .is_err()
    );
    assert_eq!(vault.storage_status()?.favorite_count, 0);
    assert_eq!(vault.list::<serde_json::Value>("history/")?.len(), 2);
    vault.set_storage_quota(None)?;
    vault.set_saved_image(&image.hash, "New", Some(image.clone()))?;
    assert_eq!(vault.storage_status()?.favorite_count, 1);
    Ok(())
}

#[test]
fn favorites_above_the_old_count_and_low_space_boundaries() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let (vault, _) = Vault::create(temp.path(), "Library", PASSWORD)?;
    for i in 0..101 {
        let asset = sample(i)?;
        vault.set_saved_image(&asset.hash, "Star", Some(asset.clone()))?;
    }
    assert_eq!(vault.storage_status()?.favorite_count, 101);
    assert_eq!(
        vault.export_versioned(&temp.path().join("favorites.ochat-backup"))?,
        4
    );
    assert!(is_low(255 * MIB, 2048 * MIB));
    assert!(!is_low(256 * MIB, 2048 * MIB));
    assert!(is_low(499 * MIB, 10_000 * MIB));
    assert!(!is_low(2048 * MIB, 1_000_000 * MIB));
    assert!(disk_space(temp.path()).total_bytes.is_some());
    Ok(())
}

#[test]
#[ignore = "large encrypted round trip, requires about 1 GiB of temporary disk space"]
fn large_images_and_favorites_round_trip_beyond_the_old_backup_ceiling() -> Result<()> {
    use image::{
        ImageEncoder,
        codecs::png::{CompressionType, FilterType, PngEncoder},
    };
    use rand::{RngCore, SeedableRng};
    let temp = tempfile::tempdir()?;
    let (vault, recovery) = Vault::create(&temp.path().join("source"), "Large", PASSWORD)?;
    let id = vault.identity().public();
    let room = room(&vault, "Album")?;
    let mut rng = rand::rngs::StdRng::seed_from_u64(74);
    let mut pixels = vec![0; 1536 * 1470 * 3];
    let mut keys = Vec::new();
    for _ in 0..16 {
        rng.fill_bytes(&mut pixels);
        let mut png = Vec::new();
        PngEncoder::new_with_quality(&mut png, CompressionType::Fast, FilterType::NoFilter)
            .write_image(&pixels, 1536, 1470, image::ExtendedColorType::Rgb8)?;
        let asset = ImageAsset::from_bytes(&png)?;
        let key = message(&vault, room, &asset)?;
        vault.put_referenced_blob(&key, &asset)?;
        vault.set_saved_image(&asset.hash, "Photo", Some(asset.clone()))?;
        keys.push((key, asset.hash));
    }
    let total = vault.storage_status()?.used_bytes;
    assert!(total > 192 * MIB);
    let archive = temp.path().join("large.ochat-backup");
    assert_eq!(vault.export_versioned(&archive)?, 4);
    let size = archive.metadata()?.len();
    assert!(size > 256 * MIB);
    eprintln!("Verified archive size {size} bytes for {total} raw image bytes");
    drop(vault);
    let target = temp.path().join("target");
    Vault::import(&target, &archive, &recovery, PASSWORD, false)?;
    let restored = Vault::unlock(&target, PASSWORD)?;
    assert_eq!(restored.identity().public(), id);
    restored.prune_unused_images()?;
    assert_eq!(restored.storage_status()?.used_bytes, total);
    assert_eq!(
        restored.list::<serde_json::Value>("history/")?.len(),
        keys.len()
    );
    for (key, hash) in keys {
        let asset = restored.get_blob::<ImageAsset>(&key)?.unwrap();
        let star = restored
            .get::<ImageAsset>(&format!("favorite-image/{hash}"))?
            .unwrap();
        assert_eq!(asset.hash, hash);
        assert_eq!(asset.bytes()?, star.bytes()?);
    }
    Ok(())
}

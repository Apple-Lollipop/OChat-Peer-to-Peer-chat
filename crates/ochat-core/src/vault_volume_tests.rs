use super::*;
use crate::{Invitation, inline_images::ImageAsset, rooms::Ownership};
use serde_json::json;

const PASSWORD: &str = "large account password";

fn object_count(vault: &Vault) -> usize {
    vault
        .db
        .lock()
        .unwrap()
        .query_row("SELECT COUNT(*) FROM objects", [], |row| {
            row.get::<_, i64>(0)
        })
        .unwrap() as usize
}

fn fill(vault: &Vault, target: usize) {
    let start = object_count(vault);
    let mut db = vault.db.lock().unwrap();
    let tx = db.transaction().unwrap();
    for i in start..target {
        vault.put_in(&tx, &format!("fixture/{i}"), &i).unwrap();
    }
    tx.commit().unwrap();
}

#[tokio::test]
async fn failed_second_insert_rolls_back_outgoing_history_and_delivery() {
    use crate::{ChatNode, Event};
    use std::sync::Arc;

    let temp = tempfile::tempdir().unwrap();
    let (vault, _) = Vault::create(temp.path(), "Sender", PASSWORD).unwrap();
    vault
        .put(
            "profile/settings",
            &Settings {
                relay_enabled: false,
                ..Default::default()
            },
        )
        .unwrap();
    let vault = Arc::new(vault);
    let node = ChatNode::start_with_vault(vault.clone()).await.unwrap();
    node.create_room("Atomic send", 0).await.unwrap();
    let room = node.snapshot().room.unwrap().id;
    let channel = node.snapshot().text_channel;
    let page = || {
        node.history_page(room, channel, Default::default())
            .unwrap()
            .entries
    };
    assert!(page().is_empty());
    assert!(node.deliveries(room).unwrap().is_empty());
    // Activity writes are now UPDATEs. Only the history row and the outbox
    // row add objects. AFTER INSERT also fires inside an uncommitted transaction.
    vault
        .put(&format!("conversation_activity/{room}"), &0u64)
        .unwrap();
    let second = object_count(&vault) + 2;
    vault
        .db
        .lock()
        .unwrap()
        .execute_batch(&format!(
            "CREATE TEMP TRIGGER fail_second_insert AFTER INSERT ON main.objects
         WHEN (SELECT count(*) FROM main.objects) = {second}
         BEGIN SELECT RAISE(ABORT, 'simulated second insert failure'); END;"
        ))
        .unwrap();
    let mut events = node.subscribe();
    let error = node.send_text("unsaved message").await.unwrap_err();
    assert!(format!("{error:#}").contains("simulated second insert failure"));
    vault
        .db
        .lock()
        .unwrap()
        .execute_batch("DROP TRIGGER temp.fail_second_insert")
        .unwrap();
    assert!(
        page().is_empty(),
        "A failed send must not appear in the timeline"
    );
    assert!(node.history(room).unwrap().is_empty());
    assert!(node.deliveries(room).unwrap().is_empty());
    while let Ok(event) = events.try_recv() {
        assert!(!matches!(
            event,
            Event::Message { .. } | Event::DeliveryChanged { .. }
        ));
    }
    node.send_text("saved message").await.unwrap();
    let entries = page();
    let deliveries = node.deliveries(room).unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].event["text"], "saved message");
    assert_eq!(deliveries.len(), 1);
    assert_eq!(deliveries[0]["id"], entries[0].event["id"]);
    assert_eq!(deliveries[0]["status"], "pending");
    node.close().await;
}

#[test]
fn v1_remains_readable_and_v3_cannot_be_substituted_for_v2() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("source");
    let target = temp.path().join("target");
    let path = temp.path().join("copy.ochat-backup");
    let (vault, recovery) = Vault::create(&source, "Legacy", PASSWORD).unwrap();
    assert_eq!(vault.export_versioned(&path).unwrap(), 2);
    let mut backup: Backup = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    backup.version = 1;
    fs::write(&path, serde_json::to_vec(&backup).unwrap()).unwrap();
    Vault::import(&target, &path, &recovery, PASSWORD, false).unwrap();
    backup.version = 3;
    fs::write(&path, serde_json::to_vec(&backup).unwrap()).unwrap();
    assert!(Vault::import(&target, &path, &recovery, PASSWORD, true).is_err());
    let restored = Vault::unlock(&target, PASSWORD).unwrap();
    assert_eq!(restored.identity().public(), vault.identity().public());
}

#[test]
fn interrupted_swap_recovers_only_a_journaled_pair_of_profiles() {
    let temp = tempfile::tempdir().unwrap();
    let target = temp.path().join("target");
    let id = Uuid::new_v4();
    let stage = temp.path().join(format!(".ochat-import-{id}"));
    let previous = temp.path().join(format!(".ochat-previous-{id}"));
    let marker = guard_path(&target).unwrap().with_extension("import");
    let (original, _) = Vault::create(&target, "Keep", PASSWORD).unwrap();
    let identity = original.identity().public();
    drop(original);
    drop(Vault::create(&stage, "New", PASSWORD).unwrap());
    fs::rename(&target, &previous).unwrap();
    assert!(!Vault::exists(&target));
    write_private(&marker, id.as_bytes()).unwrap();
    assert!(Vault::exists(&target));
    let recovered = Vault::unlock(&target, PASSWORD).unwrap();
    assert_eq!(recovered.identity().public(), identity);
    drop(recovered);
    assert!(stage.exists());
    assert!(!marker.exists());
    // Installation completed, then the new profile was explicitly reset.
    // Neither the old profile nor a stale journal may re-enable it.
    fs::rename(&target, &previous).unwrap();
    fs::rename(&stage, &target).unwrap();
    write_private(&marker, id.as_bytes()).unwrap();
    let fingerprint = Vault::reset_fingerprint(&target).unwrap();
    Vault::reset_local(&target, fingerprint).unwrap();
    assert!(!Vault::exists(&target));
    assert!(Vault::unlock(&target, PASSWORD).is_err());
    assert!(previous.exists());
}

#[test]
fn an_incomplete_scan_cannot_delete_earlier_records_or_publish_an_archive() {
    let temp = tempfile::tempdir().unwrap();
    let (vault, _) = Vault::create(&temp.path().join("source"), "Keep", PASSWORD).unwrap();
    let room = Uuid::new_v4();
    let key = format!("history/{room}/kept");
    vault.put(&key, &"original").unwrap();
    let index = format!("blob-index/inline/{room}/direct/{}", "a".repeat(64));
    vault.put(&index, &123).unwrap();
    fill(&vault, SCAN_BATCH + 1);
    vault.put("fixture/damaged", &"later page").unwrap();
    vault
        .db
        .lock()
        .unwrap()
        .execute(
            "UPDATE objects SET data=?1 WHERE id=?2",
            params![
                vec![0u8; 32],
                vault.storage_id("fixture/damaged").as_slice()
            ],
        )
        .unwrap();
    assert!(vault.prune_unused_images().is_err());
    assert!(vault.purge_room(room).is_err());
    assert!(vault.delete_prefix("history/").is_err());
    assert!(vault.list::<String>("history/").is_err());
    assert!(vault.index.lock().unwrap().is_none());
    let path = temp.path().join("partial.ochat-backup");
    assert!(vault.export(&path).is_err());
    assert!(!path.exists());
    assert_eq!(
        vault.get::<String>(&key).unwrap().as_deref(),
        Some("original")
    );
    assert_eq!(vault.get::<usize>(&index).unwrap(), Some(123));
}

#[test]
fn archive_write_failures_and_size_limit_leave_no_partial_file() {
    use std::io::Write;
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("partial.ochat-backup");
    let result = write_archive(&path, |file| {
        file.write_all(b"partial output")?;
        Err(std::io::Error::from(std::io::ErrorKind::StorageFull).into())
    });
    assert!(result.is_err());
    assert_eq!(temp.path().read_dir().unwrap().count(), 0);
    let source = temp.path().join("source");
    let (vault, recovery) = Vault::create(&source, "Large", PASSWORD).unwrap();
    let error = vault.export_bounded(&path, 8).unwrap_err();
    assert!(error.is::<BackupTooLarge>());
    assert!(error.to_string().contains("256 MiB"));
    assert!(!path.exists());
    vault.migration_copy(&path, 8).unwrap();
    let restored = temp.path().join("restored");
    Vault::import(&restored, &path, &recovery, PASSWORD, false).unwrap();
    let local = Vault::unlock(&restored, PASSWORD).unwrap();
    assert_eq!(local.identity().public(), vault.identity().public());
    assert_eq!(
        local.get::<String>("profile/name").unwrap().as_deref(),
        Some("Large")
    );
    assert!(path.exists());
    fs::write(&path, b"existing").unwrap();
    assert!(vault.export(&path).is_err());
    assert_eq!(fs::read(&path).unwrap(), b"existing");
}

#[test]
fn v4_preserves_images_favorites_and_history_but_excludes_device_preferences() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("source");
    let (vault, recovery) = Vault::create(&source, "Streamed account", PASSWORD).unwrap();
    let room = Uuid::new_v4();
    let identity = vault.identity();
    let invitation = Invitation {
        version: 2,
        room,
        name: "Images".into(),
        capacity: 2,
        secret: [7; 32],
        endpoint: iroh::EndpointAddr::new(identity.public()),
        ownership: Some(Ownership::create(&identity, room)),
    };
    vault
        .put(
            &format!("room/{room}"),
            &json!({"invitation": invitation, "members": []}),
        )
        .unwrap();
    let mut bytes = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgba8(16, 16)
        .write_to(&mut bytes, image::ImageFormat::Png)
        .unwrap();
    let image = ImageAsset::from_bytes(bytes.get_ref()).unwrap();
    let image_key = format!("inline/{room}/direct/{}", image.hash);
    let id = Uuid::new_v4();
    let message = format!("history/{room}/{}/{id}", identity.public());
    let history = json!({"room":room,"timestamp":1,"event":{"type":"message","room":room,"peer":identity.public().to_string(),"id":id,"text":format!("ochat-image:{}", image.hash)}});
    vault.put(&message, &history).unwrap();
    vault.put_referenced_blob(&image_key, &image).unwrap();
    vault
        .set_saved_image(&image.hash, "Saved", Some(image.clone()))
        .unwrap();
    vault.put("local/image-quota", &(1024 * 1024)).unwrap();
    vault.put("desktop_download/test", &"local only").unwrap();
    let text = "Original secret data".repeat(34_000);
    vault.put("fixture/large", &text).unwrap();
    let path = temp.path().join("stream.ochat-backup");
    assert_eq!(vault.export_with_threshold(&path, 4096).unwrap(), 4);
    let contents = fs::read(&path).unwrap();
    assert!(!contents.windows(20).any(|s| s == b"Original secret data"));
    let target = temp.path().join("restored");
    Vault::import(&target, &path, &recovery, PASSWORD, false).unwrap();
    let restored = Vault::unlock(&target, PASSWORD).unwrap();
    assert_eq!(restored.identity().public(), identity.public());
    assert_eq!(restored.get::<String>("fixture/large").unwrap(), Some(text));
    assert_eq!(
        restored.get::<serde_json::Value>(&message).unwrap(),
        Some(history)
    );
    assert_eq!(
        restored
            .get_blob::<ImageAsset>(&image_key)
            .unwrap()
            .unwrap()
            .data,
        image.data
    );
    assert_eq!(
        restored
            .get::<ImageAsset>(&format!("favorite-image/{}", image.hash))
            .unwrap()
            .unwrap()
            .data,
        image.data
    );
    assert!(restored.get::<u64>("local/image-quota").unwrap().is_none());
    assert!(
        restored
            .get::<String>("desktop_download/test")
            .unwrap()
            .is_none()
    );
}

#[test]
fn large_account_reopens_exports_and_restores_across_legacy_record_limit() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("source");
    let (vault, recovery) = Vault::create(&source, "Large", PASSWORD).unwrap();
    let identity = vault.identity();
    let room = Uuid::new_v4();
    let invitation = Invitation {
        version: 2,
        room,
        name: "Large room".into(),
        capacity: 2,
        secret: [7; 32],
        endpoint: iroh::EndpointAddr::new(identity.public()),
        ownership: Some(Ownership::create(&identity, room)),
    };
    vault
        .put(
            &format!("room/{room}"),
            &json!({"invitation":invitation,"members":[]}),
        )
        .unwrap();
    let mut bytes = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgba8(16, 16)
        .write_to(&mut bytes, image::ImageFormat::Png)
        .unwrap();
    let image = ImageAsset::from_bytes(bytes.get_ref()).unwrap();
    let image_key = format!("inline/{room}/direct/{}", image.hash);
    let id = Uuid::new_v4();
    let history_key = format!("history/{room}/{}/{id}", identity.public());
    let history = json!({"room":room,"timestamp":1,"event":{"type":"message","room":room,"peer":identity.public().to_string(),"id":id,"text":format!("ochat-image:{}", image.hash)}});
    let pending_key = format!("delivery/{room}/{id}");
    let pending = json!({"room":room,"message":id,"expected":[],"received":[],"attempted_at":1,"queued":true});
    vault.put(&history_key, &history).unwrap();
    vault.put(&pending_key, &pending).unwrap();
    vault.put_referenced_blob(&image_key, &image).unwrap();
    fill(&vault, 99_999);
    drop(vault);

    for total in [99_999, 100_000, 100_001] {
        let opened = Vault::unlock(&source, PASSWORD).unwrap();
        fill(&opened, total);
        assert_eq!(object_count(&opened), total);
        opened.prune_unused_images().unwrap();
        assert_eq!(
            opened.list::<String>("profile/name").unwrap(),
            vec!["Large"]
        );
        opened.put("profile/name", &"Large").unwrap();
        assert!(opened.index.lock().unwrap().is_some());
        drop(opened);
        let reopened = Vault::unlock(&source, PASSWORD).unwrap();
        assert_eq!(object_count(&reopened), total);
        let path = temp.path().join(format!("{total}.ochat-backup"));
        reopened.export(&path).unwrap();
        let backup: Backup = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(backup.version, if total > 100_000 { 3 } else { 2 });
        let target = temp.path().join(format!("target-{total}"));
        Vault::import(&target, &path, &recovery, PASSWORD, false).unwrap();
        let restored = Vault::unlock(&target, PASSWORD).unwrap();
        assert_eq!(object_count(&restored), total);
        assert_eq!(restored.identity().public(), identity.public());
        let page = restored
            .timeline_page(room, None, &Default::default())
            .unwrap();
        assert_eq!(page.entries.len(), 1);
        assert_eq!(page.entries[0].event, history["event"]);
        let queue = restored.pending_deliveries(room).unwrap();
        assert_eq!(queue.len(), 1);
        assert_eq!(queue[0].message, id);
        assert_eq!(
            restored
                .get::<serde_json::Value>(&history_key)
                .unwrap()
                .as_ref(),
            Some(&history)
        );
        assert_eq!(
            restored
                .get::<serde_json::Value>(&pending_key)
                .unwrap()
                .as_ref(),
            Some(&pending)
        );
        assert_eq!(
            restored
                .get_blob::<ImageAsset>(&image_key)
                .unwrap()
                .unwrap()
                .data,
            image.data
        );
        if total == 100_001 {
            reopened.migrate_channels().unwrap();
            let safety_copy = source.join("pre-0.10.ochat-backup");
            let backup: Backup = serde_json::from_slice(&fs::read(&safety_copy).unwrap()).unwrap();
            assert_eq!(backup.version, 3);
        }
    }
}

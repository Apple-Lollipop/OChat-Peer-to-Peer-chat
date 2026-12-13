//! Manual cold-start measurement on synthetic encrypted data only.
use ochat_core::{hub::ChatHub, settings::Settings, vault::Vault};
use std::{sync::Arc, time::Instant};
use uuid::Uuid;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "Creates a temporary 135 MiB encrypted profile for an optimized startup measurement"]
async fn large_existing_profile_opens_after_a_failed_attempt() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let dir = temp.path().join("profile");
    let password = "temporary synthetic account";
    let (vault, _) = Vault::create(&dir, "Test", password)?;
    let identity = vault.identity().public().to_string();
    vault.put("profile/schema", &3u8)?;
    vault.put(
        "profile/settings",
        &Settings {
            relay_enabled: false,
            ..Default::default()
        },
    )?;
    let payload = "x".repeat(256 * 1024);
    for i in 0..530 {
        vault.put(&format!("fixture/{i}"), &payload)?;
    }
    for _ in 0..24 {
        let room = Uuid::new_v4();
        vault.put(&format!("forgotten_room/{room}"), &room)?;
    }
    drop(vault);
    let bytes = dir.join("vault.sqlite").metadata()?.len();
    assert!(Vault::unlock(&dir, "incorrect synthetic password").is_err());
    let start = Instant::now();
    let vault = Arc::new(Vault::unlock(&dir, password)?);
    let opened = start.elapsed();
    let hub = ChatHub::start_with_vault(vault.clone()).await?;
    assert_eq!(hub.id(), identity);
    assert!(hub.archived_rooms()?.is_empty());
    assert!(hub.snapshots().is_empty());
    assert!(hub.friends()?.is_empty());
    assert!(hub.unread_counts()?.is_empty());
    println!(
        "Encrypted bytes: {bytes}, password: {opened:?}, ready: {:?}",
        start.elapsed()
    );
    assert_eq!(vault.list::<Uuid>("forgotten_room/")?.len(), 24);
    assert_eq!(vault.get::<String>("fixture/529")?, Some(payload));
    hub.close().await;
    Ok(())
}

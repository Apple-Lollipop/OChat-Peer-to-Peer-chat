use ochat_core::{Invitation, hub::ChatHub, settings::Settings, vault::Vault};
use std::{net::UdpSocket, path::Path, sync::Arc, time::Duration};

fn account(path: &Path) -> anyhow::Result<Arc<Vault>> {
    let (vault, _) = Vault::create(path, "Guest", "temporary test account")?;
    vault.put(
        "profile/settings",
        &Settings {
            relay_enabled: false,
            ..Default::default()
        },
    )?;
    Ok(Arc::new(vault))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn failed_private_join_is_not_reopened_as_an_empty_room() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let vault = account(&temp.path().join("guest"))?;
    let host = ChatHub::start("Host", false).await?;
    let invitation = host.create_room("Private", 2).await?;
    let guest = ChatHub::start_with_vault(vault.clone()).await?;

    // Keep an unresponsive loopback socket open long enough for periodic state
    // updates. The room, secret and endpoint identity remain unchanged.
    let sink = UdpSocket::bind("127.0.0.1:0")?;
    let mut unreachable = Invitation::decode(&invitation)?;
    unreachable.endpoint =
        iroh::EndpointAddr::new(unreachable.endpoint.id).with_ip_addr(sink.local_addr()?);
    assert!(guest.join(&unreachable.encode()?).await.is_err());
    assert!(guest.snapshots().is_empty());
    let archived = guest.archived_rooms()?;
    guest.close().await;
    drop(guest);

    let reopened = ChatHub::start_with_vault(vault).await?;
    reopened.join(&invitation).await?;
    let peers = reopened.snapshot().peers;
    reopened.close().await;
    host.close().await;
    assert!(
        archived.is_empty(),
        "failed handshake left a persisted room"
    );
    assert_eq!(peers.len(), 1, "retry must connect to the live host");
    assert_eq!(peers[0].id, host.id());
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn cancelling_a_join_keeps_the_existing_archive_and_releases_the_registry()
-> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let guest = ChatHub::start_with_vault(account(&temp.path().join("guest"))?).await?;
    let mut stale = Invitation::decode(&guest.create_room("Original", 2).await?)?;
    guest.leave().await;

    let sink = UdpSocket::bind("127.0.0.1:0")?;
    let peer = iroh::SecretKey::from_bytes(&rand::random());
    stale.endpoint = iroh::EndpointAddr::new(peer.public()).with_ip_addr(sink.local_addr()?);
    stale.name = "Unverified".into();
    let attempt = stale.encode()?;
    assert!(
        tokio::time::timeout(Duration::from_secs(2), guest.join(&attempt))
            .await
            .is_err()
    );
    assert!(guest.snapshots().is_empty());
    guest.reopen_room(stale.room).await?;
    assert_eq!(guest.snapshot().room.unwrap().name, "Original");
    guest.close().await;
    Ok(())
}

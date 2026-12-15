//! Run the same encrypted exchange on the host as on the iOS simulator.
//! A separate process isolates native network initialization from the
//! desktop capture tests that also initialize Windows COM.
use ochat_core::{Event, hub::ChatHub as ChatNode};
use std::{sync::Arc, time::Duration};

pub async fn echo(phone: &Arc<ChatNode>) -> anyhow::Result<()> {
    let peer = ChatNode::start("Simulator peer", false).await?;
    let invite = peer.create_room("Simulator", 2).await?;
    let mut incoming = peer.subscribe();
    let mut responses = phone.subscribe();
    phone.join(&invite).await?;
    let phone_id = phone.id();
    let peer_id = peer.id();
    phone.send_text("Bonjour 👋").await?;
    tokio::time::timeout(Duration::from_secs(20), async {
        loop {
            if let Event::Message { peer, text, .. } = incoming.recv().await?
                && peer == phone_id
                && text == "Bonjour 👋"
            {
                break;
            }
        }
        peer.send_text("Réponse 🐈").await?;
        loop {
            if let Event::Message { peer, text, .. } = responses.recv().await?
                && peer == peer_id
                && text == "Réponse 🐈"
            {
                break;
            }
        }
        Ok::<(), anyhow::Error>(())
    })
    .await??;
    peer.close().await;
    Ok(())
}

#[test]
fn simulator_echo_survives_reopening_a_vault() {
    use ochat_core::{settings::Settings, vault::Vault};
    tauri::async_runtime::block_on(async {
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("phone");
        let password = "Disposable simulator 2026!";
        let (vault, _) = Vault::create(&profile, "Simulator phone", password).unwrap();
        vault
            .put(
                "profile/settings",
                &Settings {
                    relay_enabled: false,
                    ..Default::default()
                },
            )
            .unwrap();
        let phone = ChatNode::start_with_vault(Arc::new(vault)).await.unwrap();
        echo(&phone).await.unwrap();
        let identity = phone.id();
        let room = phone.snapshot().room.unwrap().id;
        phone.close().await;
        drop(phone);
        let vault = Vault::unlock(&profile, password).unwrap();
        let reopened = ChatNode::start_with_vault(Arc::new(vault)).await.unwrap();
        assert_eq!(identity, reopened.id());
        let history = reopened.history_in_channel(room, None).unwrap();
        let messages: Vec<_> = history
            .iter()
            .filter(|e| e.event["type"] == "message")
            .collect();
        assert_eq!(messages.len(), 2);
        assert!(
            messages
                .iter()
                .any(|e| e.event["peer"] == identity && e.event["text"] == "Bonjour 👋")
        );
        assert!(
            messages
                .iter()
                .any(|e| e.event["peer"] != identity && e.event["text"] == "Réponse 🐈")
        );
        reopened.close().await;
    });
}

//! Run the same encrypted exchange on the host as on the iOS simulator.
//! A separate process isolates native network initialization from the
//! desktop capture tests that also initialize Windows COM.
use ochat_core::{Event, hub::ChatHub as ChatNode};
use std::{sync::Arc, time::Duration};

pub async fn echo(phone: &Arc<ChatNode>) -> anyhow::Result<Arc<ChatNode>> {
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
    Ok(peer)
}

pub async fn no_call(a: &ChatNode, b: &ChatNode) -> anyhow::Result<()> {
    tokio::time::timeout(Duration::from_secs(8), async {
        while a.media_busy() || b.media_busy() {
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
    })
    .await?;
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
        let peer = echo(&phone).await.unwrap();
        // The sender can cancel and the phone can decline the next call.
        // Neither endpoint may capture audio just because it is ringing.
        for cancel in [true, false] {
            peer.call_peer().await.unwrap();
            let id = peer.snapshot().call.unwrap().id;
            tokio::time::timeout(Duration::from_secs(8), async {
                while phone.snapshot().call.is_none() {
                    tokio::time::sleep(Duration::from_millis(40)).await;
                }
            })
            .await
            .unwrap();
            let call = phone.snapshot().call.unwrap();
            assert_eq!(call.status, "incoming");
            assert_eq!(call.id, id);
            assert!(!phone.snapshot().voice && !peer.snapshot().voice);
            if cancel {
                peer.end_call().await.unwrap();
            } else {
                phone
                    .end_call_in(Some(phone.snapshot().room.unwrap().id))
                    .await
                    .unwrap();
            }
            no_call(&phone, &peer).await.unwrap();
            assert!(phone.accept_with_mic(id, None).await.is_err());
        }
        peer.close().await;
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

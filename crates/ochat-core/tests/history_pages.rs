use ochat_core::{
    ChatNode, StoredMedia,
    channels::ChannelKind,
    conversations::{HistoryPageRequest, MessageRef},
    message_tools::Change,
    network_exports::HistoryEntry,
    settings::Settings,
    vault::Vault,
    voice_message,
};
use serde_json::json;
use std::{path::Path, sync::Arc, time::Duration};
use tokio::time::{sleep, timeout};
use uuid::Uuid;

fn account(root: &Path, name: &str) -> Arc<Vault> {
    let (vault, _) = Vault::create(root, name, "temporary local history profile").unwrap();
    vault
        .put(
            "profile/settings",
            &Settings {
                relay_enabled: false,
                ..Default::default()
            },
        )
        .unwrap();
    Arc::new(vault)
}

async fn until(mut condition: impl FnMut() -> bool) {
    timeout(Duration::from_secs(15), async {
        while !condition() {
            sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn equal_timestamps_paging_and_live_inserts_keep_one_complete_timeline() {
    let folder = tempfile::tempdir().unwrap();
    let vault = account(folder.path(), "Archive");
    let node = ChatNode::start_with_vault(vault.clone()).await.unwrap();
    node.create_room("Archive", 0).await.unwrap();
    let room = node.snapshot().room.unwrap().id;
    let general = node.snapshot().text_channel.unwrap();
    let peer = node.id();
    let seed = |number: u128| {
        let id = Uuid::from_u128(number);
        let entry = HistoryEntry {
            room,
            timestamp: 99,
            event: json!({"type":"message","room":room,"id":id,"peer":peer,"name":"Archive","text":format!("entry {number}"),"timestamp":42}),
        };
        vault
            .put(&format!("history/{room}/{peer}/{id}"), &entry)
            .unwrap();
    };
    for n in 1..=245 {
        seed(n);
    }
    let page = |query| node.history_page(room, Some(general), query).unwrap();
    let latest = page(Default::default());
    assert_eq!(latest.entries.len(), 100);
    assert_eq!(latest.entries[0].event["text"], "entry 146");
    assert!(latest.after.is_none());
    seed(246);
    let previous = page(HistoryPageRequest {
        before: latest.before,
        ..Default::default()
    });
    assert_eq!(previous.entries[0].event["text"], "entry 46");
    let earliest = page(HistoryPageRequest {
        before: previous.before,
        ..Default::default()
    });
    assert_eq!(earliest.entries.len(), 45);
    assert!(earliest.before.is_none());
    let mut ids = earliest
        .entries
        .iter()
        .chain(&previous.entries)
        .chain(&latest.entries)
        .map(|entry| {
            Uuid::parse_str(entry.event["id"].as_str().unwrap())
                .unwrap()
                .as_u128()
        });
    assert!(ids.by_ref().eq(1..=245));
    let newer = page(HistoryPageRequest {
        after: previous.after,
        ..Default::default()
    });
    let last = page(HistoryPageRequest {
        after: newer.after,
        ..Default::default()
    });
    assert_eq!(last.entries.len(), 1);
    assert_eq!(last.entries[0].event["text"], "entry 246");
    let target = MessageRef {
        peer,
        id: Uuid::from_u128(110),
    };
    let near = page(HistoryPageRequest {
        target: Some(target.clone()),
        ..Default::default()
    });
    assert_eq!(near.entries[50].event["text"], "entry 110");
    node.update_message(
        room,
        target.clone(),
        Change::Edit {
            text: Some("updated body".into()),
            emojis: vec![],
        },
    )
    .await
    .unwrap();
    let updated = page(HistoryPageRequest {
        target: Some(target.clone()),
        ..Default::default()
    });
    assert_eq!(updated.entries[50].event["text"], "updated body");
    assert_eq!(updated.before, near.before);
    assert_eq!(updated.after, near.after);
    assert!(
        node.history_page(
            room,
            Some(Uuid::new_v4()),
            HistoryPageRequest {
                target: Some(target),
                ..Default::default()
            }
        )
        .unwrap()
        .entries
        .is_empty()
    );
    assert!(
        node.history_page(
            room,
            Some(general),
            HistoryPageRequest {
                before: near.before,
                after: near.after,
                target: None
            }
        )
        .is_err()
    );
    node.delete_history(room).unwrap();
    assert!(page(Default::default()).entries.is_empty());
    node.close().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn secondary_channel_offers_and_decisions_survive_replay_and_restart() {
    let folder = tempfile::tempdir().unwrap();
    let av = account(&folder.path().join("a"), "Alice");
    let bv = account(&folder.path().join("b"), "Bob");
    let alice = ChatNode::start_with_vault(av.clone()).await.unwrap();
    let bob = ChatNode::start_with_vault(bv.clone()).await.unwrap();
    let invite = alice.create_room("Channels", 0).await.unwrap();
    let room = alice.snapshot().room.unwrap().id;
    let general = alice.snapshot().text_channel.unwrap();
    bob.join(&invite).await.unwrap();
    let projects = alice
        .create_channel("projects", ChannelKind::Text)
        .await
        .unwrap()
        .id;
    until(|| {
        bob.list_channels()
            .unwrap()
            .iter()
            .any(|c| c.id == projects)
    })
    .await;
    alice.select_text_channel(projects).unwrap();
    alice.send_text("control").await.unwrap();
    let path = folder.path().join("notes.txt");
    std::fs::write(&path, "fixture").unwrap();
    let file = alice.offer_file(path.clone()).await.unwrap();
    let decline = alice.offer_file(path.clone()).await.unwrap();
    let wav = voice_message::encode_wav(&vec![0.1; 48000]).unwrap();
    let voice = alice
        .offer_voice_message(Some(projects), wav)
        .await
        .unwrap();
    let check = |node: &ChatNode| {
        let items = |channel| {
            node.history_in_channel(room, Some(channel))
                .unwrap()
                .into_iter()
                .filter(|entry| {
                    matches!(
                        entry.event["type"].as_str(),
                        Some("message" | "file_offered")
                    )
                })
                .count()
        };
        assert_eq!(items(general), 0);
        assert_eq!(items(projects), 4);
        for (query, expected) in [("notes.txt", 2), ("Voice message", 1), ("control", 1)] {
            let search = |channel| {
                node.search_history_in_channel(query, Some(room), Some(channel), 0)
                    .unwrap()
                    .total
            };
            assert_eq!(search(general), 0);
            assert_eq!(search(projects), expected);
        }
        let request = HistoryPageRequest {
            target: Some(MessageRef {
                peer: alice.id(),
                id: voice.id,
            }),
            ..Default::default()
        };
        let page = node.history_page(room, Some(projects), request).unwrap();
        assert!(
            page.entries
                .iter()
                .any(|e| e.event["offer"]["id"] == voice.id.to_string())
        );
    };
    until(|| {
        [file.id, decline.id, voice.id]
            .iter()
            .all(|id| bob.incoming_offer(&alice.id(), *id).is_ok())
    })
    .await;
    bob.reject_file(&alice.id(), decline.id).unwrap();
    bob.receive_media(&alice.id(), voice.id).await.unwrap();
    let protected = folder.path().join("existing");
    std::fs::write(&protected, "keep").unwrap();
    assert!(
        bob.receive_file(&alice.id(), file.id, protected.clone())
            .await
            .is_err()
    );
    assert_eq!(std::fs::read(&protected).unwrap(), b"keep");
    assert!(bob.incoming_offer(&alice.id(), file.id).is_ok());
    bob.receive_file(&alice.id(), file.id, folder.path().join("received"))
        .await
        .unwrap();
    check(&alice);
    check(&bob);
    bob.close().await;
    until(|| alice.snapshot().peers.is_empty()).await;
    let restarted = ChatNode::start_with_vault(bv.clone()).await.unwrap();
    restarted.join(&invite).await.unwrap();
    check(&restarted);
    let fresh = alice.offer_file(path).await.unwrap();
    until(|| restarted.incoming_offer(&alice.id(), fresh.id).is_ok()).await;
    for id in [file.id, decline.id, voice.id] {
        assert!(restarted.incoming_offer(&alice.id(), id).is_err());
        assert!(restarted.reject_file(&alice.id(), id).is_err());
    }
    assert!(
        StoredMedia::open(&bv, room, &alice.id(), voice.id)
            .unwrap()
            .is_some()
    );
    let events = restarted.history_in_channel(room, Some(projects)).unwrap();
    assert_eq!(
        events
            .iter()
            .filter(|e| e.event["resolved"] == "received")
            .count(),
        2
    );
    assert_eq!(
        events
            .iter()
            .filter(|e| e.event["resolved"] == "declined")
            .count(),
        1
    );
    restarted.close().await;
    until(|| alice.snapshot().peers.is_empty()).await;
    // Simulate the 0.0.7 layout. Decisions, verified desktop receipts and
    // locally stored voice notes predate the unified outcome on the card.
    for id in [file.id, decline.id, voice.id] {
        let key = format!("history/{room}/{}/{id}", alice.id());
        let mut entry = bv.get::<HistoryEntry>(&key).unwrap().unwrap();
        entry.event.as_object_mut().unwrap().remove("resolved");
        bv.put(&key, &entry).unwrap();
    }
    bv.put(
        &format!("desktop_transfer/{room}/{}/{}", file.id, alice.id()),
        &json!({"outgoing": false, "status": "received"}),
    )
    .unwrap();
    let legacy = ChatNode::start_with_vault(bv).await.unwrap();
    legacy.join(&invite).await.unwrap();
    until(|| legacy.incoming_offer(&alice.id(), fresh.id).is_ok()).await;
    let page = legacy
        .history_page(room, Some(projects), Default::default())
        .unwrap();
    for (id, status) in [
        (file.id, "received"),
        (voice.id, "received"),
        (decline.id, "declined"),
    ] {
        assert!(legacy.incoming_offer(&alice.id(), id).is_err());
        assert!(
            page.entries
                .iter()
                .any(|e| e.event["offer"]["id"] == id.to_string() && e.event["resolved"] == status)
        );
    }
    legacy.close().await;
    alice.close().await;
    let sender = ChatNode::start_with_vault(av).await.unwrap();
    assert!(
        !sender
            .history_in_channel(room, Some(general))
            .unwrap()
            .iter()
            .any(|e| e.event["type"] == "file_offered")
    );
    assert_eq!(
        sender
            .history_in_channel(room, Some(projects))
            .unwrap()
            .iter()
            .filter(|e| e.event["type"] == "file_offered")
            .count(),
        4
    );
    sender.close().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn one_offer_can_have_two_different_persistent_outcomes() {
    let folder = tempfile::tempdir().unwrap();
    let av = account(&folder.path().join("a"), "Alice");
    let bv = account(&folder.path().join("b"), "Bob");
    let cv = account(&folder.path().join("c"), "Carol");
    let alice = ChatNode::start_with_vault(av).await.unwrap();
    let bob = ChatNode::start_with_vault(bv.clone()).await.unwrap();
    let carol = ChatNode::start_with_vault(cv.clone()).await.unwrap();
    let invite = alice.create_room("Three members", 4).await.unwrap();
    let room = alice.snapshot().room.unwrap().id;
    bob.join(&invite).await.unwrap();
    carol.join(&invite).await.unwrap();
    let source = folder.path().join("transfer.txt");
    std::fs::write(&source, b"single copy").unwrap();
    let file = alice.offer_file(source.clone()).await.unwrap();
    until(|| {
        [&bob, &carol]
            .iter()
            .all(|node| node.incoming_offer(&alice.id(), file.id).is_ok())
    })
    .await;
    bob.reject_file(&alice.id(), file.id).unwrap();
    let destination = folder.path().join("saved");
    carol
        .receive_file(&alice.id(), file.id, destination.clone())
        .await
        .unwrap();
    assert_eq!(std::fs::read(destination).unwrap(), b"single copy");
    until(|| {
        let page = alice.history_page(room, None, Default::default()).unwrap();
        [(bob.id(), false), (carol.id(), true)]
            .iter()
            .all(|(peer, accepted)| {
                page.decisions.iter().any(|d| {
                    d.event["id"] == file.id.to_string()
                        && d.event["peer"] == *peer
                        && d.event["accepted"] == *accepted
                })
            })
    })
    .await;
    bob.close().await;
    carol.close().await;
    until(|| alice.snapshot().peers.is_empty()).await;
    for (vault, expected) in [(bv, "declined"), (cv, "received")] {
        let account = ChatNode::start_with_vault(vault).await.unwrap();
        account.join(&invite).await.unwrap();
        let next = alice.offer_file(source.clone()).await.unwrap();
        until(|| account.incoming_offer(&alice.id(), next.id).is_ok()).await;
        assert!(account.incoming_offer(&alice.id(), file.id).is_err());
        assert!(
            account
                .history_page(room, None, Default::default())
                .unwrap()
                .entries
                .iter()
                .any(|entry| entry.event["offer"]["id"] == file.id.to_string()
                    && entry.event["resolved"] == expected)
        );
        account.close().await;
        until(|| alice.snapshot().peers.is_empty()).await;
    }
    alice.close().await;
}

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use ochat_core::{
    ChatNode, Invitation,
    channels::ChannelKind,
    governance::{Policy, Ticket},
    hub::ChatHub,
    invitations::{Code, Kind},
    notifications::notification_body,
    rooms::Ownership,
};
use uuid::Uuid;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn inspecting_a_controlled_code_is_offline_and_does_not_consume_it() {
    let dir = tempfile::tempdir().unwrap();
    let account = |name: &str| {
        let (vault, _) = ochat_core::vault::Vault::create(
            &dir.path().join(name),
            name,
            "synthetic invitation fixture",
        )
        .unwrap();
        vault
            .put(
                "profile/settings",
                &ochat_core::settings::Settings {
                    relay_enabled: false,
                    ..Default::default()
                },
            )
            .unwrap();
        ChatHub::start_with_vault(std::sync::Arc::new(vault))
    };
    let owner = account("Alice").await.unwrap();
    let member = account("Bob").await.unwrap();
    let visitor = account("Clara").await.unwrap();
    owner.create_room("Studio", 0).await.unwrap();
    let room = owner.snapshot().room.unwrap().id;
    let node = owner.room_node(room).unwrap();
    let channel = node
        .create_channel("actualités", ChannelKind::Text)
        .await
        .unwrap();
    node.select_text_channel(channel.id).unwrap();
    let legacy = node.create_controlled_invitation(600, 1).await.unwrap();
    let code = Code::from_legacy(&legacy, Some(&node.snapshot())).unwrap();
    let parsed = Code::parse(&code).unwrap();
    assert_eq!(parsed.preview.channel_name.as_deref(), Some("actualités"));
    assert!(node.issued_invitations()[0].redeemed.is_empty());
    member.join(&code).await.unwrap();
    assert_eq!(member.snapshot().text_channel, Some(channel.id));
    assert_eq!(node.issued_invitations()[0].redeemed.len(), 1);
    assert!(visitor.join(&code).await.is_err());
    let fresh = node.create_controlled_invitation(600, 2).await.unwrap();
    let ticket = Ticket::decode(&fresh).unwrap();
    let fresh_code = Code::from_legacy(&fresh, Some(&node.snapshot())).unwrap();
    member.join(&fresh_code).await.unwrap();
    assert!(
        node.issued_invitations()
            .iter()
            .find(|r| r.ticket.id == ticket.id)
            .unwrap()
            .redeemed
            .is_empty()
    );
    node.revoke_invitation(ticket.id).unwrap();
    assert!(visitor.join(&fresh_code).await.is_err());
    visitor.close().await;
    member.close().await;
    owner.close().await;
}

fn envelope(bytes: &[u8]) -> String {
    format!("ochat:{}", URL_SAFE_NO_PAD.encode(bytes))
}

#[test]
fn signed_ticket_bytes_survive_a_round_trip_and_are_still_verified() {
    let owner = iroh::SecretKey::from_bytes(&rand::random());
    let room = Uuid::new_v4();
    let policy = Policy::create(
        &owner,
        Ownership::create(&owner, room),
        room,
        1,
        Default::default(),
        Default::default(),
    )
    .unwrap();
    let ticket = Ticket::create(
        &owner,
        room,
        "Projects".into(),
        iroh::EndpointAddr::new(owner.public()),
        1,
        7,
        policy,
    )
    .unwrap();
    let legacy = ticket.encode().unwrap();
    let code = Code::from_legacy(&legacy, None).unwrap();
    let parsed = Code::parse(&code).unwrap();
    assert_eq!(parsed.preview.kind, Kind::Ticket);
    assert_eq!(parsed.preview.expires_at, Some(1));
    assert_eq!(parsed.legacy, legacy);
    let mut bad = ticket;
    bad.maximum_uses = 20;
    let mut bytes = vec![1, b't', 0];
    bytes.extend(serde_json::to_vec(&bad).unwrap());
    assert!(Code::parse(&envelope(&bytes)).is_err());
}

#[test]
fn malformed_codes_are_rejected_and_notification_excerpts_are_private() {
    for input in [
        "ochat-recovery1:secret",
        "ochat1:old",
        "ochat:!",
        "ochat:",
        "ochat-contact2:bad",
        &envelope(&[2, b'r', 0]),
        &envelope(&[1, b'q', 0]),
        &envelope(&[1, b'r', 244]),
        &envelope(&[1, b'c', 4]),
        &"x".repeat(32_001),
    ] {
        assert!(Code::parse(input).is_err());
    }
    let body = notification_body(
        "Hi ochat:xyz_123-abc, ochat-contact2:secret ochat3:old ochat-invite:ticket",
        true,
        false,
    );
    assert_eq!(
        body,
        "Hi [Invitation], [Invitation] [Invitation] [Invitation]"
    );
    assert!(!notification_body("ochat-recovery1:private.123", true, false).contains("private"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn group_code_opens_its_text_channel_and_preserves_old_codes() {
    let owner = ChatNode::start("Alice", false).await.unwrap();
    let receiver = ChatHub::start("Bob", false).await.unwrap();
    let legacy = owner.create_room("Studio", 0).await.unwrap();
    let projects = owner
        .create_channel("projects", ChannelKind::Text)
        .await
        .unwrap();
    owner.select_text_channel(projects.id).unwrap();
    let code = Code::from_legacy(&legacy, Some(&owner.snapshot())).unwrap();
    let parsed = Code::parse(&code).unwrap();
    assert!(code.starts_with("ochat:"));
    assert_eq!(parsed.legacy, legacy);
    assert_eq!(parsed.preview.channel, Some(projects.id));
    assert_eq!(parsed.preview.channel_name.as_deref(), Some("projects"));
    let preview = serde_json::to_string(&parsed.preview).unwrap();
    assert!(!preview.contains("secret") && !preview.contains("endpoint"));
    let mut old = Invitation::decode(&legacy).unwrap();
    old.version = 2;
    let v2 = format!(
        "ochat2:{}",
        URL_SAFE_NO_PAD.encode(serde_json::to_vec(&old).unwrap())
    );
    assert_eq!(Code::parse(&v2).unwrap().preview.room, Some(old.room));
    receiver.join(&code).await.unwrap();
    assert_eq!(receiver.snapshot().text_channel, Some(projects.id));
    let voice = owner
        .list_channels()
        .unwrap()
        .into_iter()
        .find(|c| c.kind == ChannelKind::Voice)
        .unwrap();
    let mut forged = URL_SAFE_NO_PAD.decode(&code[6..]).unwrap();
    forged[3..19].copy_from_slice(voice.id.as_bytes());
    receiver.join(&envelope(&forged)).await.unwrap();
    assert_ne!(receiver.snapshot().text_channel, Some(voice.id));
    assert!(!receiver.snapshot().voice);
    receiver.close().await;
    owner.close().await;
}

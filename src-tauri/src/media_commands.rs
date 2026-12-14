use super::*;
use ochat_core::visual::{VisualControl, VisualKind};
#[tauri::command]
pub async fn prepare_capture(
    webview: tauri::Webview,
    state: State<'_, DesktopState>,
    room: Uuid,
    media: Uuid,
    kind: String,
) -> Reply<Uuid> {
    if webview.label() != "main"
        || !webview
            .url()
            .is_ok_and(|url| capture_permissions::trusted_url(&url))
    {
        return Err("Capture is unavailable in this window".into());
    }
    let account = node(&state).await?;
    if !account.snapshots().iter().any(|snapshot| {
        snapshot.voice
            && snapshot.room.as_ref().is_some_and(|r| r.id == room)
            && snapshot
                .call
                .as_ref()
                .map(|call| call.id)
                .or(snapshot.voice_channel)
                .unwrap_or(room)
                == media
    }) {
        return Err("Join voice or accept the call before sharing".into());
    }
    let lease = account
        .snapshots()
        .into_iter()
        .find(|s| s.voice && s.room.as_ref().is_some_and(|r| r.id == room))
        .and_then(|s| s.call.map(|c| c.id).or(s.voice_session))
        .unwrap_or(media);
    state
        .effects
        .capture_permissions
        .prepare(&kind, room, media, lease)
}
#[tauri::command]
pub fn release_capture_permission(state: State<'_, DesktopState>, token: Uuid) {
    state.effects.capture_permissions.release(token);
}
#[tauri::command]
pub async fn save_video_preferences(
    state: State<'_, DesktopState>,
    video: ochat_core::settings::VideoPreferences,
) -> Reply<()> {
    node(&state)
        .await?
        .save_video_preferences(video)
        .await
        .map_err(error)
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct PacketMetadata {
    room: Uuid,
    control: VisualControl,
    sequence: u64,
    timestamp: u64,
    key: bool,
    #[serde(default)]
    low_bytes: usize,
}

// Local IPC only. A two-byte LE header length and JSON metadata precede the
// original compressed frame. The network protocol and peer checks stay intact.
fn unpack_visual(bytes: &[u8]) -> Reply<(PacketMetadata, &[u8], Option<&[u8]>)> {
    const INVALID: &str = "Invalid video packet";
    let &[lo, hi, ..] = bytes else {
        return Err(INVALID.into());
    };
    let length = usize::from(u16::from_le_bytes([lo, hi]));
    if length > 1024 || bytes.len() <= length + 2 {
        return Err(INVALID.into());
    }
    let (meta, data) = bytes[2..].split_at(length);
    let packet: PacketMetadata = serde_json::from_slice(meta).map_err(|_| INVALID)?;
    let primary = data.len().checked_sub(packet.low_bytes).ok_or(INVALID)?;
    if !packet.control.active
        || packet.control.kind == VisualKind::SystemAudio
        || primary == 0
        || primary > ochat_core::visual::MAX_PACKET
        || packet.low_bytes > ochat_core::visual::MAX_PACKET
        || (packet.low_bytes > 0
            && (packet.control.kind != VisualKind::Screen
                || packet.control.profile.codec != ochat_core::visual::VisualCodec::Vp8))
    {
        return Err(INVALID.into());
    }
    let (main, low) = data.split_at(primary);
    Ok((packet, main, (!low.is_empty()).then_some(low)))
}

// Android's WebView bridge serializes binary IPC requests as JSON. Bound
// the encoded payload before decoding, then apply the same packet checks.
#[cfg(any(target_os = "android", test))]
fn decode_android_packet(value: &serde_json::Value) -> Reply<Vec<u8>> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    const LIMIT: usize = 2 + 1024 + 2 * ochat_core::visual::MAX_PACKET;
    let data = value
        .get("packet")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty() && s.len() <= LIMIT.div_ceil(3) * 4)
        .ok_or("Invalid video packet")?;
    let bytes = STANDARD.decode(data).map_err(|_| "Invalid video packet")?;
    if bytes.len() > LIMIT {
        return Err("Invalid video packet".into());
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn send_visual_packet(
    #[allow(unused_variables)] app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    request: tauri::ipc::Request<'_>,
) -> Reply<ochat_core::visual::VisualSendStats> {
    #[cfg(desktop)]
    use base64::{Engine, engine::general_purpose::STANDARD};
    #[cfg(target_os = "android")]
    let decoded;
    let body = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes,
        #[cfg(target_os = "android")]
        tauri::ipc::InvokeBody::Json(value) => {
            decoded = decode_android_packet(value)?;
            &decoded
        }
        #[cfg(not(target_os = "android"))]
        _ => return Err("Missing video packet".into()),
    };
    let (
        PacketMetadata {
            room,
            control,
            sequence,
            timestamp,
            key,
            ..
        },
        data,
        low,
    ) = unpack_visual(body)?;
    let account = node(&state).await?;
    let sent = account
        .send_visual_variants(
            room,
            control.clone(),
            sequence,
            timestamp,
            key,
            data.to_vec(),
            low.map(<[u8]>::to_vec),
        )
        .await
        .map_err(error)?;
    #[cfg(desktop)]
    if state
        .effects
        .viewer
        .displays(room, &account.id(), control.kind, control.media)
    {
        state.effects.viewer.route(
            &app,
            &Event::VisualPacket {
                room,
                peer: account.id(),
                control,
                sequence,
                timestamp,
                key,
                data: STANDARD.encode(data),
            },
        );
    }
    Ok(sent)
}

#[test]
fn binary_video_ipc_is_bounded_and_preserves_frame_bytes() {
    let id = Uuid::new_v4();
    let meta = serde_json::to_vec(&serde_json::json!({
        "room":id,"sequence":5,"timestamp":1234567,"key":true,
        "control":{"kind":"screen","session":id,"media":id,"active":true}
    }))
    .unwrap();
    let mut packet = (meta.len() as u16).to_le_bytes().to_vec();
    packet.extend(meta);
    for len in 0..=packet.len() {
        assert!(unpack_visual(&packet[..len]).is_err());
    }
    let frame = [0xff, 0xd8, 0x00, 0x80, 0xff, 0xd9];
    packet.extend(frame);
    {
        use base64::{Engine, engine::general_purpose::STANDARD};
        let encoded = serde_json::json!({"packet":STANDARD.encode(&packet)});
        assert_eq!(decode_android_packet(&encoded).unwrap(), packet);
        for invalid in [
            serde_json::json!({}),
            serde_json::json!({"packet":"%bad"}),
            serde_json::json!({"packet":"A".repeat(1_500_000)}),
        ] {
            assert!(decode_android_packet(&invalid).is_err());
        }
    }
    let (header, bytes, low) = unpack_visual(&packet).unwrap();
    assert!(low.is_none());
    assert_eq!(header.room, id);
    assert_eq!(header.timestamp, 1234567);
    assert_eq!(bytes, frame);
    packet.extend(vec![1; ochat_core::visual::MAX_PACKET]);
    assert!(unpack_visual(&packet).is_err());
    assert!(unpack_visual(&[1, 0, 0xff, 1]).is_err());
    assert!(unpack_visual(&[0xff, 0xff]).is_err());
    let two = |length| {
        let meta = serde_json::to_vec(&serde_json::json!({
            "room":id,"sequence":5,"timestamp":1234567,"key":false,"low_bytes":length,
            "control":{"kind":"screen","session":id,"media":id,"active":true,
            "profile":{"codec":"vp8","width":1280,"height":720,"fps":30}}
        }))
        .unwrap();
        let mut packet = (meta.len() as u16).to_le_bytes().to_vec();
        packet.extend(meta);
        packet.extend([1, 2, 3, 4, 5, 6, 7]);
        packet
    };
    let packet = two(3);
    let (_, main, low) = unpack_visual(&packet).unwrap();
    assert_eq!(main, &[1, 2, 3, 4]);
    assert_eq!(low.unwrap(), &[5, 6, 7]);
    assert!(unpack_visual(&two(7)).is_err());
    assert!(unpack_visual(&two(8)).is_err());
}
#[cfg(desktop)]
#[tauri::command]
pub async fn start_system_audio(
    state: State<'_, DesktopState>,
    room: Uuid,
    parent: VisualControl,
) -> Reply<VisualControl> {
    node(&state)
        .await?
        .start_system_audio(room, parent)
        .await
        .map_err(error)
}
#[cfg(desktop)]
#[tauri::command]
pub async fn stop_system_audio(
    state: State<'_, DesktopState>,
    room: Uuid,
    parent: VisualControl,
) -> Reply<()> {
    node(&state)
        .await?
        .stop_system_audio(room, parent)
        .map_err(error)
}
#[tauri::command]
pub async fn start_visual(
    state: State<'_, DesktopState>,
    room: Uuid,
    kind: VisualKind,
    profile: Option<ochat_core::visual::VisualProfile>,
) -> Reply<VisualControl> {
    node(&state)
        .await?
        .start_visual_profile(room, kind, profile.unwrap_or_default())
        .await
        .map_err(error)
}
#[tauri::command]
pub async fn stop_visual(
    #[allow(unused_variables)] app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    room: Uuid,
    control: VisualControl,
) -> Reply<()> {
    #[cfg(desktop)]
    let account = node(&state).await?;
    #[cfg(desktop)]
    state
        .effects
        .viewer
        .source_stopped(&app, room, &account.id(), control.kind, control.session);
    node(&state)
        .await?
        .stop_visual(room, control)
        .map_err(error)
}
#[tauri::command]
pub fn system_audio_capabilities() -> serde_json::Value {
    serde_json::json!({"available":cfg!(target_os="windows"),"excludes_ochat":true})
}
#[tauri::command]
pub async fn send_visual_frame(
    state: State<'_, DesktopState>,
    room: Uuid,
    control: VisualControl,
    sequence: u64,
    jpeg: String,
) -> Reply<usize> {
    node(&state)
        .await?
        .send_visual_frame(room, control, sequence, jpeg)
        .await
        .map_err(error)
}
#[tauri::command]
pub async fn set_deafened(
    state: State<'_, DesktopState>,
    room: Option<Uuid>,
    deafened: bool,
) -> Reply<()> {
    node(&state)
        .await?
        .set_deafened_in(room, deafened)
        .map_err(error)
}
#[tauri::command]
pub async fn set_peer_volume(
    state: State<'_, DesktopState>,
    peer: String,
    volume: f32,
) -> Reply<()> {
    node(&state)
        .await?
        .set_peer_volume(peer, volume)
        .await
        .map_err(error)
}
#[cfg(desktop)]
#[derive(Serialize)]
pub struct DropFailure {
    index: usize,
    code: &'static str,
}

#[cfg(desktop)]
#[tauri::command]
pub async fn send_dropped_files(
    state: State<'_, DesktopState>,
    room: Uuid,
    channel: Option<Uuid>,
    paths: Vec<PathBuf>,
    reply_to: Option<ochat_core::conversations::MessageRef>,
) -> Reply<Vec<DropFailure>> {
    let node = node(&state).await?;
    if paths.is_empty() || paths.len() > 16 {
        return Err("Drop between 1 and 16 files at a time".into());
    }
    let mut failed = Vec::new();
    // The WebView owns the original order. Do not send back local paths or
    // file-system error strings, even for files which share the same name.
    for (index, path) in paths.into_iter().enumerate() {
        if !path.is_absolute() || !tokio::fs::metadata(&path).await.is_ok_and(|m| m.is_file()) {
            failed.push(DropFailure {
                index,
                code: "not_file",
            });
            continue;
        }
        if let Err(e) = send_chat_path(&node, room, channel, path, reply_to.clone()).await {
            let code = if e == "Use an image smaller than 8 MiB" {
                "image_limit"
            } else if e == ochat_core::vault::vault_storage::IMAGE_QUOTA_REACHED {
                "image_quota"
            } else {
                "send_failed"
            };
            failed.push(DropFailure { index, code });
        }
    }
    Ok(failed)
}
#[cfg(desktop)]
#[tauri::command]
pub async fn import_personal_emoji(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    name: String,
) -> Reply<bool> {
    let node = node(&state).await?;
    let french = locale::french(&node.settings());
    let path = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title(locale::text(
                french,
                "Add to My emojis",
                "Ajouter à Mes émojis",
            ))
            .add_filter(
                locale::text(french, "Static image", "Image fixe"),
                &["png", "jpg", "jpeg", "webp"],
            )
            .blocking_pick_file()
    })
    .await
    .map_err(error)?;
    let Some(path) = path else { return Ok(false) };
    let path = path.into_path().map_err(error)?;
    if tokio::fs::metadata(&path).await.map_err(error)?.len() > 10 * 1024 * 1024 {
        return Err("Choose an image smaller than 10 MiB".into());
    }
    let bytes = tokio::fs::read(path).await.map_err(error)?;
    tauri::async_runtime::spawn_blocking(move || {
        node.edit_personal_emoji(None, &name, Some(bytes), false)
    })
    .await
    .map_err(error)?
    .map_err(error)?;
    Ok(true)
}
#[cfg(desktop)]
#[tauri::command]
pub fn pause_shortcuts(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    paused: bool,
) -> Reply<()> {
    let epoch = state.shortcut_pause_epoch.fetch_add(1, Ordering::SeqCst) + 1;
    shortcuts::pause(&app, paused)?;
    if paused {
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(15)).await;
            let state = app.state::<DesktopState>();
            if state.shortcut_pause_epoch.load(Ordering::SeqCst) == epoch {
                let _ = shortcuts::pause(&app, false);
            }
        });
    }
    Ok(())
}

#[tauri::command]
pub async fn watch_visual(
    #[allow(unused_variables)] app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    room: Uuid,
    peer: String,
    control: VisualControl,
    watching: bool,
    volume: f32,
) -> Reply<()> {
    let account = node(&state).await?;
    account
        .watch_visual(room, &peer, control.clone(), watching, volume)
        .map_err(error)?;
    #[cfg(desktop)]
    if !watching {
        state
            .effects
            .viewer
            .source_stopped(&app, room, &peer, control.kind, control.session);
    }
    Ok(())
}
#[tauri::command]
pub async fn request_visual_keyframe(
    #[allow(unused_variables)] webview: tauri::Webview,
    state: State<'_, DesktopState>,
    room: Uuid,
    peer: String,
    control: VisualControl,
) -> Reply<()> {
    #[cfg(desktop)]
    if webview.label() == "visual-viewer"
        && !state.effects.viewer.allows_keyframe(room, &peer, &control)
    {
        return Err("This stream is not selected in the video viewer".into());
    }
    node(&state)
        .await?
        .request_visual_keyframe(room, &peer, control)
        .map_err(error)
}

/// Send supported images inline; other files keep explicit transfer consent.
pub async fn send_chat_path(
    node: &Arc<ChatNode>,
    room: Uuid,
    channel: Option<Uuid>,
    path: PathBuf,
    reply_to: Option<ochat_core::conversations::MessageRef>,
) -> Reply<bool> {
    let extension = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if matches!(extension.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp") {
        use tokio::io::AsyncReadExt;
        let file = tokio::fs::File::open(&path).await.map_err(error)?;
        let limit = ochat_core::inline_images::MAX_IMAGE;
        let mut bytes = Vec::new();
        file.take(limit as u64 + 1)
            .read_to_end(&mut bytes)
            .await
            .map_err(error)?;
        if bytes.len() > limit {
            return Err("Use an image smaller than 8 MiB".into());
        }
        node.send_inline_reply(room, channel, bytes, reply_to)
            .await
            .map_err(error)?;
        Ok(true)
    } else {
        node.offer_file_in_channel(room, channel, path)
            .await
            .map_err(error)?;
        Ok(false)
    }
}

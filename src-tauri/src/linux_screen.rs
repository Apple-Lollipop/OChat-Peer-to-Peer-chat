//! Native portal/PipeWire capture. The webview never chooses a Wayland screen itself.
use super::*;
use ochat_core::visual::VisualControl;
#[cfg(target_os = "android")]
use std::sync::atomic::AtomicBool;
use tokio_util::sync::CancellationToken;
#[derive(Clone)]
pub struct Capture {
    pub request: Uuid,
    pub cancel: CancellationToken,
    pub preview_busy: Arc<AtomicBool>,
    pub preview_ready: Arc<AtomicBool>,
    pub approve: Arc<tokio::sync::Notify>,
    #[cfg(any(mobile, test))]
    pub(super) confirmed: Arc<std::sync::OnceLock<MobileScreen>>,
}
impl Capture {
    pub fn stop(&self) {
        self.cancel.cancel();
    }
}

/// Metadata only. A WebView reload can reattach the stop button to an
/// already approved stream, never acquire a new device or confirm a preview.
#[cfg(any(mobile, test))]
#[derive(Clone, Serialize)]
pub(super) struct MobileScreen {
    request: Uuid,
    room: Uuid,
    lease: Uuid,
    control: VisualControl,
    full_display: bool,
}

#[cfg(any(mobile, test))]
impl Capture {
    pub(super) fn publishing(
        &self,
        room: Uuid,
        lease: Uuid,
        control: &VisualControl,
        full_display: bool,
    ) {
        let _ = self.confirmed.set(MobileScreen {
            request: self.request,
            room,
            lease,
            control: control.clone(),
            full_display,
        });
    }

    pub(super) fn resume_screen(&self, voice: Option<&Snapshot>) -> Option<MobileScreen> {
        if self.cancel.is_cancelled() {
            return None;
        }
        let live = self.confirmed.get().filter(|screen| {
            voice.is_some_and(|s| matches_voice(s, screen.room, screen.control.media, screen.lease))
        });
        if live.is_none() {
            // A lost picker/preview has no UI left to give consent.
            self.stop();
        }
        live.cloned()
    }
}

#[tauri::command]
pub fn screen_capture_capabilities() -> serde_json::Value {
    #[cfg(target_os = "ios")]
    return serde_json::json!({
        "native":true,"gallery":false,"backend":"replaykit",
        "full_display":ios_visual::supports_display()
    });
    #[cfg(target_os = "android")]
    return serde_json::json!({"native":true,"gallery":false,"backend":"projection"});
    #[cfg(desktop)]
    {
        let portal = cfg!(target_os = "linux");
        serde_json::json!({
            "native": portal,
            "gallery": screen_sources::gallery_available(),
            "backend": if portal { "portal" } else { "webview" }
        })
    }
}
#[tauri::command]
pub fn confirm_linux_screen(state: State<'_, DesktopState>, request: Uuid) -> Reply<()> {
    let active = state.effects.linux_screen.lock().unwrap();
    let capture = active
        .as_ref()
        .filter(|c| {
            c.request == request
                && !c.cancel.is_cancelled()
                && c.preview_ready.swap(false, Ordering::AcqRel)
        })
        .ok_or("The preview has expired")?;
    capture.approve.notify_one();
    Ok(())
}
#[tauri::command]
pub fn stop_linux_screen(state: State<'_, DesktopState>, request: Uuid) {
    #[cfg(desktop)]
    state.effects.screen_sources.stop(request);
    if let Some(capture) = state
        .effects
        .linux_screen
        .lock()
        .unwrap()
        .as_ref()
        .filter(|c| c.request == request)
    {
        capture.stop();
    }
}
#[tauri::command]
pub fn acknowledge_screen_preview(state: State<'_, DesktopState>, request: Uuid) {
    if let Some(capture) = state
        .effects
        .linux_screen
        .lock()
        .unwrap()
        .as_ref()
        .filter(|c| c.request == request)
    {
        capture.preview_busy.store(false, Ordering::Release);
    }
}
#[tauri::command]
pub async fn start_linux_screen(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    state: State<'_, DesktopState>,
    room: Uuid,
    media: Uuid,
    lease: Uuid,
    request: Uuid,
    prefs: ochat_core::settings::CapturePreferences,
    full_display: Option<bool>,
) -> Reply<VisualControl> {
    #[cfg(not(target_os = "ios"))]
    if full_display == Some(true) {
        return Err("The iPhone display picker is unavailable".into());
    }
    if webview.label() != "main"
        || !webview
            .url()
            .is_ok_and(|url| capture_permissions::trusted_url(&url))
    {
        return Err("Screen capture is unavailable in this window".into());
    }
    prefs.validate().map_err(error)?;
    let account = node(&state).await?;
    if !active(&account, room, media, lease) {
        return Err("Join voice before sharing a screen".into());
    }
    if !state
        .effects
        .capture_permissions
        .consume("screen", |r, m, l| r == room && m == media && l == lease)
    {
        return Err("Reopen screen sharing settings to choose a source".into());
    }
    let capture = Capture {
        request,
        cancel: CancellationToken::new(),
        preview_busy: Arc::new(AtomicBool::new(false)),
        preview_ready: Arc::new(AtomicBool::new(false)),
        approve: Arc::new(tokio::sync::Notify::new()),
        #[cfg(any(mobile, test))]
        confirmed: Default::default(),
    };
    if let Some(old) = state
        .effects
        .linux_screen
        .lock()
        .unwrap()
        .replace(capture.clone())
    {
        old.stop();
    }
    #[cfg(target_os = "linux")]
    {
        native::start(
            app,
            state.effects.clone(),
            account,
            room,
            media,
            lease,
            capture,
            prefs,
        )
        .await
        .map_err(error)
    }
    #[cfg(target_os = "android")]
    {
        android_projection::start(app, account, room, media, lease, capture, prefs).await
    }
    #[cfg(target_os = "ios")]
    {
        let screen = ios_visual::SourceKind::Screen {
            full_display: full_display.unwrap_or(false),
        };
        ios_visual::start(app, account, room, media, lease, capture, prefs, screen).await
    }
    #[cfg(not(any(target_os = "linux", target_os = "android", target_os = "ios")))]
    {
        let _ = (app, account, capture);
        Err("Use the system screen chooser on this platform".into())
    }
}
pub(super) fn active(account: &ChatNode, room: Uuid, media: Uuid, lease: Uuid) -> bool {
    // Called for every captured frame. Inspect only the room holding the grant.
    account
        .room_node(room)
        .is_ok_and(|node| matches_voice(&node.snapshot(), room, media, lease))
}

fn matches_voice(s: &Snapshot, room: Uuid, media: Uuid, lease: Uuid) -> bool {
    s.voice
        && s.room.as_ref().is_some_and(|r| r.id == room)
        && s.call
            .as_ref()
            .map(|c| c.id)
            .or(s.voice_channel)
            .unwrap_or(room)
            == media
        && s.call
            .as_ref()
            .map(|c| c.id)
            .or(s.voice_session)
            .unwrap_or(media)
            == lease
}
#[cfg(target_os = "linux")]
mod native {
    use super::*;
    use anyhow::{Context, Result, ensure};
    use ashpd::desktop::{
        PersistMode,
        screencast::{CursorMode, Screencast, SelectSourcesOptions, SourceType},
    };
    use base64::{Engine, engine::general_purpose::STANDARD};
    use gstreamer::{self as gst, prelude::*};
    use ochat_core::visual::{MAX_JPEG, MAX_PACKET, VisualCodec, VisualKind, VisualProfile};
    use std::os::fd::AsRawFd;

    fn portal_error(error: ashpd::Error) -> anyhow::Error {
        let code = match error {
            ashpd::Error::Response(ashpd::desktop::ResponseError::Cancelled)
            | ashpd::Error::Portal(ashpd::PortalError::Cancelled(_)) => "screen_portal_cancelled",
            ashpd::Error::Portal(ashpd::PortalError::NotAllowed(_)) => "screen_portal_denied",
            ashpd::Error::PortalNotFound(_) => "screen_portal_unavailable",
            ashpd::Error::RequiresVersion(_, _) => "screen_portal_unsupported",
            _ => "screen_portal_session",
        };
        anyhow::anyhow!(code)
    }

    #[test]
    fn distinguishes_picker_cancellation_from_denial_and_startup_failure() {
        use ashpd::{Error, PortalError, desktop::ResponseError};
        for (error, code) in [
            (
                Error::Response(ResponseError::Cancelled),
                "screen_portal_cancelled",
            ),
            (
                Error::Portal(PortalError::Cancelled(String::new())),
                "screen_portal_cancelled",
            ),
            (
                Error::Portal(PortalError::NotAllowed(String::new())),
                "screen_portal_denied",
            ),
            (Error::NoResponse, "screen_portal_session"),
        ] {
            assert_eq!(portal_error(error).to_string(), code);
        }
    }
    struct Pipeline(gst::Pipeline);
    impl Pipeline {
        fn ended(&self) -> bool {
            self.0.bus().is_some_and(|bus| {
                bus.pop_filtered(&[gst::MessageType::Error, gst::MessageType::Eos])
                    .is_some()
            })
        }
    }
    impl Drop for Pipeline {
        fn drop(&mut self) {
            let _ = self.0.set_state(gst::State::Null);
        }
    }
    pub async fn start(
        app: tauri::AppHandle,
        effects: Arc<Effects>,
        account: Arc<ChatNode>,
        room: Uuid,
        media: Uuid,
        lease: Uuid,
        capture: Capture,
        prefs: ochat_core::settings::CapturePreferences,
    ) -> Result<VisualControl> {
        let watcher = capture.clone();
        let observer = account.clone();
        tokio::spawn(async move {
            loop {
                tokio::select! {_=watcher.cancel.cancelled()=>break,_=tokio::time::sleep(Duration::from_millis(100))=>{if !active(&observer,room,media,lease){watcher.stop();break;}}}
            }
        });
        let portal = match Screencast::new().await {
            Ok(portal) => portal,
            Err(_) => {
                capture.stop();
                anyhow::bail!("screen_portal_unavailable");
            }
        };
        let session = match portal.create_session(Default::default()).await {
            Ok(session) => session,
            Err(e) => {
                capture.stop();
                return Err(portal_error(e));
            }
        };
        let setup = async {
            let sources = portal
                .available_source_types()
                .await
                .map_err(portal_error)?
                & (SourceType::Monitor | SourceType::Window);
            ensure!(!sources.is_empty(), "screen_portal_unsupported");
            let cursor = if portal
                .available_cursor_modes()
                .await
                .map_err(portal_error)?
                .contains(CursorMode::Embedded)
            {
                CursorMode::Embedded
            } else {
                CursorMode::Hidden
            };
            portal
                .select_sources(
                    &session,
                    SelectSourcesOptions::default()
                        .set_sources(sources)
                        .set_multiple(false)
                        .set_cursor_mode(cursor)
                        .set_persist_mode(PersistMode::DoNot),
                )
                .await
                .map_err(portal_error)?
                .response()
                .map_err(portal_error)?;
            let response = portal
                .start(&session, None, Default::default())
                .await
                .map_err(portal_error)?
                .response()
                .map_err(portal_error)?;
            let stream = response
                .streams()
                .first()
                .context("screen_portal_no_source")?;
            let fd = portal
                .open_pipe_wire_remote(&session, Default::default())
                .await
                .map_err(portal_error)?;
            ensure!(
                active(&account, room, media, lease) && !capture.cancel.is_cancelled(),
                "The voice session ended before capture started"
            );
            gst::init().context("screen_portal_pipeline")?;
            let (source_w, source_h) = stream.size().unwrap_or((1920, 1080));
            let scale = (prefs.height as f64 / source_h.max(1) as f64)
                .min((prefs.height as f64 * 16.0 / 9.0) / source_w.max(1) as f64)
                .min(1.0);
            let width = ((source_w.max(1) as f64 * scale) as u32 / 2 * 2).clamp(2, 1920);
            let height = ((source_h.max(1) as f64 * scale) as u32 / 2 * 2).clamp(2, 1080);
            let fps = prefs.fps.min(15);
            let quality = match prefs.quality.as_str() {
                "economy" => 45,
                "detail" => 80,
                _ => 65,
            };
            let description = format!(
                "pipewiresrc fd={} path={} do-timestamp=true ! queue max-size-buffers=2 max-size-bytes=0 max-size-time=0 leaky=downstream ! videoconvert ! videoscale add-borders=true ! videorate drop-only=true ! video/x-raw,width={width},height={height},framerate={fps}/1 ! jpegenc name=encoder quality={quality} ! appsink name=frames max-buffers=1 drop=true sync=false",
                fd.as_raw_fd(),
                stream.pipe_wire_node_id()
            );
            let pipeline = gst::parse::launch(&description)
                .context("screen_portal_pipeline")?
                .downcast::<gst::Pipeline>()
                .map_err(|_| anyhow::anyhow!("Could not create the screen pipeline"))?;
            let pipeline = Pipeline(pipeline);
            let sink = pipeline
                .0
                .by_name("frames")
                .context("Missing capture output")?
                .downcast::<gstreamer_app::AppSink>()
                .map_err(|_| anyhow::anyhow!("Invalid capture output"))?;
            let encoder = pipeline
                .0
                .by_name("encoder")
                .context("Missing JPEG encoder")?;
            pipeline
                .0
                .set_state(gst::State::Playing)
                .context("screen_portal_pipeline")?;
            // Until the private preview is confirmed no control is advertised,
            // no subscriber is registered and no packet is sent to the room.
            let mut tick = tokio::time::interval(Duration::from_millis(200));
            let limit = tokio::time::sleep(Duration::from_secs(120));
            tokio::pin!(limit);
            loop {
                tokio::select! {
                    _=capture.approve.notified()=>break,
                    _=&mut limit=>anyhow::bail!("The preview has expired"),
                    _=tick.tick()=>{}
                }
                ensure!(
                    !pipeline.ended() && !sink.is_eos(),
                    "The selected screen or window is no longer available"
                );
                if capture.preview_busy.load(Ordering::Acquire) {
                    continue;
                }
                let Some(sample) = sink.try_pull_sample(gst::ClockTime::ZERO) else {
                    continue;
                };
                let Some(buffer) = sample.buffer() else {
                    continue;
                };
                let Ok(map) = buffer.map_readable() else {
                    continue;
                };
                if map.is_empty() || map.len() > 8 * 1024 * 1024 {
                    continue;
                }
                capture.preview_ready.store(true, Ordering::Release);
                capture.preview_busy.store(true, Ordering::Release);
                app.emit_to(
                    "main",
                    "ochat",
                    serde_json::json!({
                        "type":"native_screen_frame","preview":true,"request":capture.request,
                        "room":room,"data":STANDARD.encode(map.as_slice())
                    }),
                )?;
            }
            ensure!(
                !capture.cancel.is_cancelled() && active(&account, room, media, lease),
                "This call has ended"
            );
            // Permission may have been withdrawn while confirmation was open.
            ensure!(
                !pipeline.ended() && !sink.is_eos(),
                "The selected screen or window is no longer available"
            );
            let control = account
                .start_visual_profile(
                    room,
                    VisualKind::Screen,
                    VisualProfile {
                        codec: VisualCodec::Jpeg,
                        width,
                        height,
                        fps,
                    },
                )
                .await?;
            Ok::<_, anyhow::Error>((pipeline, sink, encoder, fd, control, quality))
        };
        let result = tokio::select! {_=capture.cancel.cancelled()=>Err(anyhow::anyhow!("Screen sharing was cancelled")),result=setup=>result};
        let (pipeline, sink, encoder, fd, control, mut quality) = match result {
            Ok(parts) => parts,
            Err(error) => {
                capture.stop();
                let _ = session.close().await;
                return Err(error);
            }
        };
        let answer = control.clone();
        let work = capture.clone();
        let (tx, mut rx) = tokio::sync::mpsc::channel(1);
        let worker = std::thread::spawn(move || {
            let _fd = fd;
            // Stop the pipeline before releasing its borrowed PipeWire FD.
            let running = pipeline;
            while !work.cancel.is_cancelled() && !running.ended() {
                if let Some(sample) = sink.try_pull_sample(gst::ClockTime::from_mseconds(100)) {
                    let Some(buffer) = sample.buffer() else {
                        continue;
                    };
                    let Ok(map) = buffer.map_readable() else {
                        continue;
                    };
                    let limit = if control.profile.revision() == 1 {
                        MAX_JPEG
                    } else {
                        MAX_PACKET
                    };
                    if map.len() > limit {
                        quality = (quality - 10).max(5);
                        encoder.set_property("quality", quality);
                        continue;
                    }
                    let timestamp = buffer.pts().map(|p| p.nseconds() / 1000).unwrap_or(0);
                    if tx
                        .blocking_send((map.as_slice().to_vec(), timestamp))
                        .is_err()
                    {
                        break;
                    }
                } else if sink.is_eos() {
                    break;
                }
            }
        });
        let published = answer.clone();
        tokio::spawn(async move {
            let answer = published;
            let local_id = account.id();
            let request = capture.request;
            let mut sequence = 0u64;
            let mut preview_at = std::time::Instant::now() - Duration::from_secs(1);
            loop {
                let next = tokio::select! {_=capture.cancel.cancelled()=>None,next=rx.recv()=>next};
                let Some((bytes, timestamp)) = next else {
                    break;
                };
                if capture.cancel.is_cancelled() {
                    break;
                }
                if !active(&account, room, media, lease) {
                    break;
                }
                sequence = sequence.wrapping_add(1);
                let preview = preview_at.elapsed() >= Duration::from_millis(333)
                    && !capture.preview_busy.swap(true, Ordering::AcqRel);
                let local =
                    effects
                        .viewer
                        .displays(room, &local_id, VisualKind::Screen, answer.media);
                // Only WebView previews need base64. QUIC accepts the original
                // bounded JPEG directly, including when no preview is open.
                let data = (preview || local).then(|| STANDARD.encode(&bytes));
                if preview {
                    preview_at = std::time::Instant::now();
                    let frame = serde_json::json!({
                        "type": "native_screen_frame",
                        "request": request,
                        "room": room,
                        "control": answer,
                        "sequence": sequence,
                        "timestamp": timestamp,
                        "key": true,
                        "data": data
                    });
                    if app.emit_to("main", "ochat", frame).is_err() {
                        capture.preview_busy.store(false, Ordering::Release);
                    }
                }
                let send = account.send_visual_bytes(
                    room,
                    answer.clone(),
                    sequence,
                    timestamp,
                    true,
                    bytes,
                );
                let result =
                    tokio::select! {_=capture.cancel.cancelled()=>break,result=send=>result};
                if result.is_err() {
                    break;
                }
                if let Some(data) = data.filter(|_| local) {
                    effects.viewer.route(
                        &app,
                        &Event::VisualPacket {
                            room,
                            peer: local_id.clone(),
                            control: answer.clone(),
                            sequence,
                            timestamp,
                            key: true,
                            data,
                        },
                    );
                }
            }
            capture.stop();
            drop(rx);
            let _ = account.stop_visual(room, answer.clone());
            let _ = app.emit_to(
                "main",
                "ochat",
                serde_json::json!({"type":"native_screen_stopped","request":request,"room":room}),
            );
            let _ = session.close().await;
            let _ = tokio::task::spawn_blocking(move || worker.join()).await;
        });
        Ok(answer)
    }
}

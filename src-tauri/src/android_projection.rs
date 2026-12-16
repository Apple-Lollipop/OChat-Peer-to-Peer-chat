//! One system grant per projection. The private preview is never sent to peers.
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use linux_screen::{Capture, active};
use ochat_core::visual::{VisualCodec, VisualControl, VisualKind, VisualProfile};
use serde_json::json;
use std::time::Instant;

pub(super) struct Projection(pub tauri::plugin::PluginHandle<tauri::Wry>);

#[derive(serde::Deserialize)]
struct Frame {
    width: u32,
    height: u32,
    data: String,
}

struct SessionGuard {
    app: tauri::AppHandle,
    capture: Capture,
}

impl Drop for SessionGuard {
    fn drop(&mut self) {
        self.capture.stop();
        let request = self.capture.request;
        let app = self.app.clone();
        tauri::async_runtime::spawn(async move {
            let _ = app
                .state::<Projection>()
                .0
                .run_mobile_plugin_async::<()>("stopProjection", json!({ "request": request }))
                .await;
        });
    }
}

impl SessionGuard {
    async fn frame(&self) -> Reply<Option<Frame>> {
        let projection = self.app.state::<Projection>();
        tokio::select! {
            _ = self.capture.cancel.cancelled() => Err("Screen sharing ended".into()),
            frame = projection.0.run_mobile_plugin_async("projectionFrame",json!({"request":self.capture.request})) => frame.map_err(error),
        }
    }
}

pub(super) async fn start(
    app: tauri::AppHandle,
    account: Arc<ChatNode>,
    room: Uuid,
    media: Uuid,
    lease: Uuid,
    capture: Capture,
    prefs: ochat_core::settings::CapturePreferences,
) -> Reply<VisualControl> {
    let request = capture.request;
    let owner = SessionGuard {
        app: app.clone(),
        capture: capture.clone(),
    };
    let fps = prefs.fps.min(10);
    let setup = async {
        app.state::<Projection>()
            .0
            .run_mobile_plugin_async::<()>(
                "chooseProjection",
                json!({"request":request,"height":prefs.height,"quality":prefs.quality}),
            )
            .await
            .map_err(error)?;
        let mut profile = None;
        let mut interval = tokio::time::interval(Duration::from_millis(300));
        loop {
            tokio::select! {
                _ = capture.approve.notified() => break,
                _ = interval.tick() => {}
            }
            if !active(&account, room, media, lease) {
                return Err("This call has ended".to_string());
            }
            if capture.preview_busy.load(Ordering::Acquire) {
                continue;
            }
            if let Some(frame) = owner.frame().await? {
                let video = VisualProfile {
                    codec: VisualCodec::Jpeg,
                    width: frame.width,
                    height: frame.height,
                    fps,
                };
                video.validate().map_err(error)?;
                profile = Some(video);
                capture.preview_ready.store(true, Ordering::Release);
                capture.preview_busy.store(true, Ordering::Release);
                app.emit_to("main", "ochat", json!({
                    "type":"native_screen_frame", "preview":true, "request":request, "data":frame.data
                })).map_err(error)?;
            }
        }
        profile.ok_or_else(|| "No preview available".to_string())
    };
    let profile = tokio::select! {
        _ = capture.cancel.cancelled() => return Err("Screen sharing cancelled".into()),
        _ = tokio::time::sleep(Duration::from_secs(90)) => return Err("The preview has expired".into()),
        result = setup => result?,
    };
    if capture.cancel.is_cancelled() || !active(&account, room, media, lease) {
        return Err("This call has ended".into());
    }
    let control = account
        .start_visual_profile(room, VisualKind::Screen, profile)
        .await
        .map_err(error)?;
    capture.publishing(room, lease, &control, true);
    let stream = control.clone();
    tauri::async_runtime::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_millis(1000 / u64::from(fps)));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let start = Instant::now();
        let mut sequence = 0u64;
        loop {
            tokio::select! {
                _ = capture.cancel.cancelled() => break,
                _ = tick.tick() => {}
            }
            if !active(&account, room, media, lease) {
                break;
            }
            let frame = match owner.frame().await {
                Ok(Some(frame)) => frame,
                Ok(None) => continue,
                Err(_) => break,
            };
            if capture.cancel.is_cancelled() || !active(&account, room, media, lease) {
                break;
            }
            let Ok(bytes) = STANDARD.decode(&frame.data) else {
                break;
            };
            let timestamp = start.elapsed().as_micros() as u64;
            sequence += 1;
            if !capture.preview_busy.swap(true, Ordering::AcqRel) {
                let _ = app.emit_to("main","ochat",json!({
                    "type":"native_screen_frame","request":request,"room":room,
                    "control":stream,"sequence":sequence,"timestamp":timestamp,"key":true,"data":frame.data
                }));
            }
            let send =
                account.send_visual_bytes(room, stream.clone(), sequence, timestamp, true, bytes);
            tokio::select! {
                _ = capture.cancel.cancelled() => break,
                result = send => if result.is_err() { break; }
            }
        }
        drop(owner);
        let _ = account.stop_visual(room, stream);
        let _ = app.emit_to(
            "main",
            "ochat",
            json!({"type":"native_screen_stopped","request":request,"room":room}),
        );
    });
    Ok(control)
}

//! Camera, app-only ReplayKit and explicit iOS 27 full-display capture.
//! The system picker and the private preview are separate consent steps.
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use linux_screen::{Capture, active};
use ochat_core::{
    settings::CapturePreferences,
    visual::{MAX_PACKET, VisualCodec, VisualControl, VisualKind, VisualProfile},
};
use serde_json::json;
use std::{collections::HashMap, sync::LazyLock, time::Instant};
use tokio::sync::watch;

#[cfg(target_os = "ios")]
unsafe extern "C" {
    fn ochat_start_camera(ticket: u64, height: u32, fps: u32, quality: f64, rear: i32);
    fn ochat_stop_camera(ticket: u64);
    fn ochat_start_screen(ticket: u64, height: u32, fps: u32, quality: f64);
    fn ochat_stop_screen(ticket: u64);
    fn ochat_supports_display() -> bool;
    fn ochat_start_display(ticket: u64, height: u32, fps: u32, quality: f64);
    fn ochat_approve_display(ticket: u64);
    fn ochat_stop_display(ticket: u64);
}

#[cfg(target_os = "ios")]
pub(super) fn supports_display() -> bool {
    // SAFETY: this is a runtime availability query without UIKit access.
    unsafe { ochat_supports_display() }
}

#[derive(Clone, Copy)]
pub(super) enum SourceKind {
    Camera { rear: bool },
    Screen { full_display: bool },
}

// Keep at most one unconsumed frame per source, including while a network
// write is slow. An old callback cannot reach the next capture session.
#[derive(Clone)]
enum Frame {
    Pending,
    Jpeg(Arc<[u8]>),
    Ended(i32),
}
static NEXT: AtomicU64 = AtomicU64::new(1);
static SOURCES: LazyLock<SyncMutex<HashMap<u64, watch::Sender<Frame>>>> =
    LazyLock::new(Default::default);

#[unsafe(no_mangle)]
extern "C" fn ochat_video_frame(ticket: u64, bytes: *const u8, len: usize) {
    if bytes.is_null() || !(1..=MAX_PACKET).contains(&len) {
        return;
    }
    if let Some(tx) = SOURCES.lock().unwrap().get(&ticket) {
        // SAFETY: NSData remains live for this synchronous callback and is
        // copied before the caller returns to its autorelease pool.
        let data = unsafe { std::slice::from_raw_parts(bytes, len) };
        tx.send_replace(Frame::Jpeg(Arc::from(data)));
    }
}

#[unsafe(no_mangle)]
extern "C" fn ochat_video_end(ticket: u64, reason: i32) {
    if let Some(tx) = SOURCES.lock().unwrap().remove(&ticket) {
        tx.send_replace(Frame::Ended(reason));
    }
}

struct Source {
    ticket: u64,
    kind: SourceKind,
    capture: Capture,
}

impl Drop for Source {
    fn drop(&mut self) {
        self.capture.stop();
        SOURCES.lock().unwrap().remove(&self.ticket);
        #[cfg(target_os = "ios")]
        // SAFETY: only the matching ticket is stopped. No borrowed pointers.
        unsafe {
            match self.kind {
                SourceKind::Camera { .. } => ochat_stop_camera(self.ticket),
                SourceKind::Screen {
                    full_display: false,
                } => ochat_stop_screen(self.ticket),
                SourceKind::Screen { full_display: true } => ochat_stop_display(self.ticket),
            }
        }
    }
}

#[tauri::command]
pub fn stop_ios_camera(state: State<'_, DesktopState>, request: Uuid) {
    let active = state.effects.ios_camera.lock().unwrap();
    if let Some(capture) = active.as_ref().filter(|c| c.request == request) {
        capture.stop();
    }
}

#[tauri::command]
pub fn acknowledge_camera_preview(state: State<'_, DesktopState>, request: Uuid) {
    let active = state.effects.ios_camera.lock().unwrap();
    if let Some(capture) = active.as_ref().filter(|c| c.request == request) {
        capture.preview_busy.store(false, Ordering::Release);
    }
}

#[tauri::command]
pub async fn start_ios_camera(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    room: Uuid,
    media: Uuid,
    lease: Uuid,
    request: Uuid,
    prefs: CapturePreferences,
    rear: bool,
) -> Reply<VisualControl> {
    prefs.validate().map_err(error)?;
    let account = node(&state).await?;
    if !active(&account, room, media, lease)
        || !state
            .effects
            .capture_permissions
            .consume("camera", |r, m, l| (r, m, l) == (room, media, lease))
    {
        return Err("Reopen camera settings during an active call.".into());
    }
    let capture = Capture {
        request,
        cancel: Default::default(),
        preview_busy: Default::default(),
        preview_ready: Default::default(),
        approve: Default::default(),
        confirmed: Default::default(),
    };
    if let Some(old) = state
        .effects
        .ios_camera
        .lock()
        .unwrap()
        .replace(capture.clone())
    {
        old.stop();
    }
    start(
        app,
        account,
        room,
        media,
        lease,
        capture,
        prefs,
        SourceKind::Camera { rear },
    )
    .await
}

fn profile(prefs: &CapturePreferences, kind: VisualKind) -> VisualProfile {
    let screen = kind == VisualKind::Screen;
    let height = prefs.height.min(if screen { 720 } else { 1080 });
    // Both orientations fit this envelope without renegotiating mid-call.
    VisualProfile {
        codec: VisualCodec::Jpeg,
        width: height * 16 / 9,
        height,
        fps: prefs.fps.min(if screen { 10 } else { 15 }),
    }
}

pub(super) async fn start(
    app: tauri::AppHandle,
    account: Arc<ChatNode>,
    room: Uuid,
    media: Uuid,
    lease: Uuid,
    capture: Capture,
    prefs: CapturePreferences,
    source: SourceKind,
) -> Reply<VisualControl> {
    let kind = match source {
        SourceKind::Camera { .. } => VisualKind::Camera,
        SourceKind::Screen { .. } => VisualKind::Screen,
    };
    let video = profile(&prefs, kind);
    video.validate().map_err(error)?;
    let request = capture.request;
    let ticket = NEXT.fetch_add(1, Ordering::Relaxed);
    let owner = Source {
        ticket,
        kind: source,
        capture: capture.clone(),
    };
    let (tx, mut rx) = watch::channel(Frame::Pending);
    SOURCES.lock().unwrap().insert(ticket, tx);
    #[cfg(target_os = "ios")]
    {
        let quality = match prefs.quality.as_str() {
            "economy" => 0.4,
            "detail" => 0.82,
            _ => 0.63,
        };
        // SAFETY: native producers only receive scalar values. Their callbacks
        // are routed by ticket and ignored once the owner has been dropped.
        unsafe {
            match source {
                SourceKind::Camera { rear } => {
                    ochat_start_camera(ticket, video.height, video.fps, quality, rear.into())
                }
                SourceKind::Screen {
                    full_display: false,
                } => ochat_start_screen(ticket, video.height, video.fps, quality),
                SourceKind::Screen { full_display: true } => {
                    ochat_start_display(ticket, video.height, video.fps, quality)
                }
            }
        }
    }
    #[cfg(not(target_os = "ios"))]
    ochat_video_end(ticket, 2);

    let deadline = tokio::time::sleep(Duration::from_secs(90));
    tokio::pin!(deadline);
    let mut check = tokio::time::interval(Duration::from_millis(150));
    let mut preview = false;
    loop {
        tokio::select! {
            biased;
            _ = capture.cancel.cancelled() => return Err("Capture cancelled".into()),
            _ = &mut deadline => return Err("The preview has expired".into()),
            _ = check.tick() => {
                if !active(&account, room, media, lease) { return Err("This call has ended".into()); }
            }
            _ = capture.approve.notified(), if preview => break,
            result = rx.changed() => {
                if result.is_err() { return Err("Capture was interrupted. You can try again.".into()); }
                let frame = rx.borrow_and_update().clone();
                match frame {
                    Frame::Ended(1) => return Err("Capture permission denied".into()),
                    Frame::Ended(4) => return Err("Display capture not authorized by signing profile".into()),
                    Frame::Ended(_) if matches!(source, SourceKind::Screen { full_display: true }) =>
                        return Err("Display capture unavailable".into()),
                    Frame::Ended(_) => return Err("Capture is unavailable on this device.".into()),
                    Frame::Jpeg(_) if kind == VisualKind::Camera => break,
                    Frame::Jpeg(bytes) if !preview => {
                        // Freeze one still rather than capturing the preview of
                        // the preview. No peer can watch until confirmation.
                        preview = true;
                        capture.preview_ready.store(true, Ordering::Release);
                        app.emit_to("main", "ochat", json!({
                            "type":"native_screen_frame", "preview":true,
                            "request":request, "room":room, "data":STANDARD.encode(bytes)
                        })).map_err(error)?;
                    }
                    _ => {}
                }
            }
        }
    }
    if capture.cancel.is_cancelled()
        || !active(&account, room, media, lease)
        || rx.has_changed().is_err()
    {
        return Err("This call has ended".into());
    }
    let control = account
        .start_visual_profile(room, kind, video)
        .await
        .map_err(error)?;
    if let SourceKind::Screen { full_display } = source {
        capture.publishing(room, lease, &control, full_display);
    }
    let stream = control.clone();
    // Discard any frame captured before confirmation.
    rx.mark_unchanged();
    #[cfg(target_os = "ios")]
    if matches!(source, SourceKind::Screen { full_display: true }) {
        // SAFETY: a cancelled, superseded or interrupted ticket is ignored.
        unsafe { ochat_approve_display(ticket) };
    }
    tauri::async_runtime::spawn(async move {
        let start = Instant::now();
        let mut sequence = 0u64;
        loop {
            tokio::select! {
                biased;
                _ = capture.cancel.cancelled() => break,
                _ = check.tick() => {
                    if !active(&account, room, media, lease) { break; }
                    continue;
                }
                result = rx.changed() => if result.is_err() { break; }
            }
            let Frame::Jpeg(bytes) = rx.borrow_and_update().clone() else {
                break;
            };
            if capture.cancel.is_cancelled() || !active(&account, room, media, lease) {
                break;
            }
            sequence += 1;
            let timestamp = start.elapsed().as_micros() as u64;
            if kind == VisualKind::Camera && !capture.preview_busy.swap(true, Ordering::AcqRel) {
                let _ = app.emit_to("main", "ochat", json!({
                    "type":"native_camera_frame","request":request,"room":room,
                    "control":stream,"sequence":sequence,"timestamp":timestamp,"key":true,"data":STANDARD.encode(&bytes)
                }));
            }
            let send = account.send_visual_bytes(
                room,
                stream.clone(),
                sequence,
                timestamp,
                true,
                bytes.to_vec(),
            );
            tokio::select! {
                _ = capture.cancel.cancelled() => break,
                result = send => if result.is_err() { break; }
            }
        }
        drop(owner);
        let _ = account.stop_visual(room, stream);
        let event = if kind == VisualKind::Camera {
            "native_camera_stopped"
        } else {
            "native_screen_stopped"
        };
        let _ = app.emit_to(
            "main",
            "ochat",
            json!({"type":event,"request":request,"room":room}),
        );
    });
    Ok(control)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stale_frames_and_callbacks_do_not_restart_a_source() {
        let ticket = NEXT.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = watch::channel(Frame::Pending);
        SOURCES.lock().unwrap().insert(ticket, tx);
        let data = [1u8, 2, 3];
        ochat_video_frame(ticket, data.as_ptr(), MAX_PACKET + 1);
        assert!(matches!(*rx.borrow(), Frame::Pending));
        ochat_video_frame(ticket, data.as_ptr(), data.len());
        assert!(matches!(&*rx.borrow(), Frame::Jpeg(bytes) if bytes.as_ref() == data));
        ochat_video_end(ticket, 1);
        ochat_video_frame(ticket, data.as_ptr(), data.len());
        assert!(matches!(*rx.borrow(), Frame::Ended(1)));
    }

    #[test]
    fn mobile_profiles_fit_the_existing_wire_format() {
        let prefs = CapturePreferences {
            height: 1080,
            fps: 60,
            ..Default::default()
        };
        let screen = profile(&prefs, VisualKind::Screen);
        let camera = profile(&prefs, VisualKind::Camera);
        screen.validate().unwrap();
        camera.validate().unwrap();
        assert_eq!((screen.width, screen.height, screen.fps), (1280, 720, 10));
        assert_eq!((camera.width, camera.height, camera.fps), (1920, 1080, 15));
    }
}

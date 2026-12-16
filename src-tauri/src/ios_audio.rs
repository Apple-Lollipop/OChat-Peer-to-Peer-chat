//! Permission and lifecycle for calls started in the foreground. An incoming
//! ring alone must never request permission or open the microphone.
use super::{DesktopState, Reply, error, locale, node};
use std::{
    ffi::c_void,
    sync::OnceLock,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{Emitter, Manager};
use tokio::sync::{Mutex, MutexGuard, oneshot};

unsafe extern "C" {
    fn ochat_request_microphone(context: *mut c_void, reply: extern "C" fn(*mut c_void, i32));
    fn ochat_observe_call_interruptions(
        stop: extern "C" fn(),
        changed: extern "C" fn(i32, i32),
        background: extern "C" fn(i32),
    );
    fn ochat_set_audio_route(call: i32, speaker: i32, automatic: i32) -> i32;
    fn ochat_current_audio_output() -> i32;
}

fn output_name(port: i32) -> &'static str {
    match port {
        1 => "speaker",
        2 => "receiver",
        3 => "headset",
        _ => "system",
    }
}

pub(super) async fn current_output(app: &tauri::AppHandle) -> String {
    let (send, receive) = oneshot::channel();
    if app
        .run_on_main_thread(move || {
            // SAFETY: observe AVAudioSession on the main queue without changing it.
            let _ = send.send(unsafe { ochat_current_audio_output() });
        })
        .is_err()
    {
        return "system".into();
    }
    output_name(receive.await.unwrap_or_default()).into()
}

pub(super) async fn route(
    app: &tauri::AppHandle,
    call: bool,
    speaker: Option<bool>,
    automatic: bool,
) -> Reply<String> {
    let (send, receive) = oneshot::channel();
    app.run_on_main_thread(move || {
        // SAFETY: UIKit access and changes of output ownership are serialized
        // on the main queue. Only scalar values cross the bridge.
        let output = unsafe {
            ochat_set_audio_route(
                i32::from(call),
                speaker.map_or(-1, i32::from),
                i32::from(automatic),
            )
        };
        let _ = send.send(output);
    })
    .map_err(error)?;
    match receive.await.map_err(error)? {
        port @ 0..=3 => Ok(output_name(port).into()),
        _ => Err("Audio routing failed".into()),
    }
}

static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
static PROMPT: Mutex<()> = Mutex::const_new(());
static BACKGROUND: AtomicBool = AtomicBool::new(false);

pub(super) fn backgrounded() -> bool {
    BACKGROUND.load(Ordering::Acquire)
}

extern "C" fn background(value: i32) {
    BACKGROUND.store(value != 0, Ordering::Release);
    if value != 0
        && let Some(app) = APP.get()
    {
        // Cancel private drafts, mic tests and pending permissions. Ongoing
        // duplex calls own their own audio worker and are left untouched.
        app.state::<DesktopState>().effects.stop_test();
    }
}

pub(super) fn setup(app: &mut tauri::App) {
    if APP.set(app.handle().clone()).is_ok() {
        // SAFETY: this callback remains valid for the lifetime of the app.
        unsafe { ochat_observe_call_interruptions(interrupted, route_changed, background) };
    }
}

extern "C" fn route_changed(port: i32, disconnected: i32) {
    let Some(app) = APP.get() else { return };
    let output = output_name(port);
    let _ = app.emit_to(
        "main",
        "ochat",
        serde_json::json!({"type":"audio_route", "output":output, "disconnected":disconnected != 0}),
    );
}

extern "C" fn interrupted() {
    let Some(app) = APP.get() else { return };
    // Invalidate a pending grant before waiting for a call transition.
    app.state::<DesktopState>().effects.stop_test();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<DesktopState>();
        let _guard = state.account_guard.lock().await;
        if let Ok(hub) = node(&state).await {
            for snapshot in hub.snapshots() {
                let Some(room) = snapshot.room else { continue };
                if let Some(call) = snapshot.call {
                    if call.status != "incoming" {
                        let _ = hub.end_call_in(Some(room.id)).await;
                    }
                } else if snapshot.voice {
                    let _ = hub.stop_voice_in(Some(room.id)).await;
                }
            }
        }
    });
}

extern "C" fn answer(context: *mut c_void, status: i32) {
    // SAFETY: ochat_request_microphone consumes the boxed sender exactly once.
    // A late answer is safe even if the Tauri command has already expired.
    let sender = unsafe { Box::from_raw(context.cast::<oneshot::Sender<i32>>()) };
    let _ = sender.send(status);
}

// The user may lock or switch accounts while the permission prompt is up.
// Take the account guard only afterwards and keep it through call setup.
pub(super) async fn authorize<'a>(
    app: &tauri::AppHandle,
    state: &'a DesktopState,
) -> Reply<MutexGuard<'a, ()>> {
    let _prompt = PROMPT
        .try_lock()
        .map_err(|_| "Microphone request pending")?;
    let epoch = state.effects.recording_epoch.load(Ordering::SeqCst);
    let french = locale::french(&node(state).await?.settings());
    let cancelled = locale::text(
        french,
        "Microphone request cancelled. Reopen Ochat and try again.",
        "Demande d’accès au micro annulée. Revenez dans Ochat et réessayez.",
    );
    let (send, receive) = oneshot::channel::<i32>();
    app.run_on_main_thread(move || {
        let context = Box::into_raw(Box::new(send)).cast();
        // SAFETY: the Objective-C bridge calls answer once on every path.
        unsafe { ochat_request_microphone(context, answer) };
    })
    .map_err(error)?;
    let status = tokio::time::timeout(Duration::from_secs(120), receive)
        .await
        .map_err(|_| cancelled)?
        .map_err(|_| cancelled)?;
    let guard = state.account_guard.lock().await;
    if backgrounded() || epoch != state.effects.recording_epoch.load(Ordering::SeqCst) || status < 0
    {
        return Err(cancelled.into());
    }
    if status != 1 {
        return Err(locale::text(
            french,
            "Allow microphone access for Ochat in Settings > Privacy & Security > Microphone.",
            "Autorisez le micro dans Réglages > Confidentialité et sécurité > Microphone pour Ochat.",
        )
        .into());
    }
    Ok(guard)
}

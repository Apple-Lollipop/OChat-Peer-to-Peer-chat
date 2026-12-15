//! Foreground private calls. Never prompt for an incoming ring or open the
//! microphone here. Only the core's accepted-call audio worker starts IO.
use super::{DesktopState, Reply, error, locale, node};
use std::{ffi::c_void, sync::OnceLock, sync::atomic::Ordering, time::Duration};
use tauri::Manager;
use tokio::sync::{Mutex, MutexGuard, oneshot};

unsafe extern "C" {
    fn ochat_request_microphone(context: *mut c_void, reply: extern "C" fn(*mut c_void, i32));
    fn ochat_observe_call_interruptions(stop: extern "C" fn());
}

static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
static PROMPT: Mutex<()> = Mutex::const_new(());

pub(super) fn setup(app: &mut tauri::App) {
    if APP.set(app.handle().clone()).is_ok() {
        // SAFETY: this callback remains valid for the lifetime of the app.
        unsafe { ochat_observe_call_interruptions(interrupted) };
    }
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
                if let (Some(room), Some(call)) = (snapshot.room, snapshot.call)
                    && call.status != "incoming"
                {
                    let _ = hub.end_call_in(Some(room.id)).await;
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
    if epoch != state.effects.recording_epoch.load(Ordering::SeqCst) || status < 0 {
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

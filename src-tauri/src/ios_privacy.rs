//! UIKit calls are confined to the main thread.
use super::{DesktopState, Reply, node};
use std::sync::OnceLock;
use tauri::Manager;

unsafe extern "C" {
    fn ochat_is_active() -> bool;
    fn ochat_watch_network(changed: extern "C" fn());
    fn ochat_install_privacy_cover(webview: *mut std::ffi::c_void);
    fn ochat_copy_secret(bytes: *const u8, len: usize);
}

// Keep only the application handle across lock/unlock. Iroh checks the
// interface snapshot and handles transport rebinding on a real change.
static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

extern "C" fn network_changed() {
    if let Some(app) = APP.get() {
        tauri::async_runtime::spawn(async move {
            if let Ok(account) = node(&app.state::<DesktopState>()).await {
                account.network_change().await;
            }
        });
    }
}

pub(super) fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    super::ios_audio::setup(app);
    let window = app.get_webview_window("main").ok_or("Missing chat view")?;
    window.with_webview(|webview| {
        // SAFETY: Tauri supplies a live WKWebView here on the UI thread.
        unsafe { ochat_install_privacy_cover(webview.inner()) };
    })?;
    if APP.set(app.handle().clone()).is_ok() {
        // SAFETY: this function pointer is valid for the process lifetime.
        unsafe { ochat_watch_network(network_changed) };
    }
    Ok(())
}

pub(super) async fn active(app: &tauri::AppHandle) -> bool {
    let (tx, rx) = tokio::sync::oneshot::channel();
    if app
        .run_on_main_thread(move || {
            // SAFETY: UIKit is queried synchronously on the main queue.
            let _ = tx.send(unsafe { ochat_is_active() });
        })
        .is_err()
    {
        return false;
    }
    rx.await.unwrap_or(false)
}

pub(super) fn copy_secret(app: &tauri::AppHandle, text: String) -> Reply<()> {
    let text = zeroize::Zeroizing::new(text);
    app.run_on_main_thread(move || {
        // SAFETY: UIKit copies the UTF-8 bytes before this closure returns.
        unsafe { ochat_copy_secret(text.as_ptr(), text.len()) };
    })
    .map_err(super::error)
}

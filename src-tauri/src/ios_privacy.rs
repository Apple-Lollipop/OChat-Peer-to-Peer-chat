//! UIKit calls are confined to the main thread.
use super::Reply;
use tauri::Manager;

unsafe extern "C" {
    fn ochat_install_privacy_cover(webview: *mut std::ffi::c_void);
    fn ochat_copy_secret(bytes: *const u8, len: usize);
}

pub(super) fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let window = app.get_webview_window("main").ok_or("Missing chat view")?;
    window.with_webview(|webview| {
        // SAFETY: Tauri supplies a live WKWebView here on the UI thread.
        unsafe { ochat_install_privacy_cover(webview.inner()) };
    })?;
    Ok(())
}

pub(super) fn copy_secret(app: &tauri::AppHandle, text: String) -> Reply<()> {
    let text = zeroize::Zeroizing::new(text);
    app.run_on_main_thread(move || {
        // SAFETY: UIKit copies the UTF-8 bytes before this closure returns.
        unsafe { ochat_copy_secret(text.as_ptr(), text.len()) };
    })
    .map_err(super::error)
}

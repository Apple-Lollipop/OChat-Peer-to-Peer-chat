//! Only the trusted main UI receives viewer IDs. The always-on-top window
//! receives a count and a session-bound, deliberately narrow control surface.
use super::*;
use std::time::Instant;
const LABEL: &str = "share-toolbar";

#[derive(Clone, Copy)]
struct Live {
    room: Uuid,
    session: Uuid,
    request: Option<Uuid>,
    protected: bool,
    start: Instant,
    count: usize,
    audio: bool,
    french: bool,
}
#[derive(Default)]
pub struct Toolbar {
    current: SyncMutex<Option<Live>>,
    tray: SyncMutex<Option<tauri::menu::MenuItem<tauri::Wry>>>,
    // Serialize window creation independently of audio, capture and tray events.
    window: Mutex<()>,
}
impl Toolbar {
    pub fn menu(&self, item: tauri::menu::MenuItem<tauri::Wry>) {
        *self.tray.lock().unwrap() = Some(item);
    }
    fn set_menu(&self, active: bool, french: bool) {
        let item = self.tray.lock().unwrap().clone();
        if let Some(item) = item {
            let _ = item.set_text(if french {
                "Arrêter le partage"
            } else {
                "Stop sharing"
            });
            let _ = item.set_enabled(active);
        }
    }
    pub fn close(&self, app: &tauri::AppHandle, expected: Option<Uuid>) {
        let mut current = self.current.lock().unwrap();
        if expected.is_some() && current.as_ref().map(|c| c.session) != expected {
            return;
        }
        let last = current.take();
        drop(current);
        if let Some(live) = last {
            self.set_menu(false, live.french);
        }
        if let Some(w) = app.get_webview_window(LABEL) {
            let _ = w.hide();
        }
    }
}

#[tauri::command]
pub async fn screen_audience(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    room: Uuid,
    session: Uuid,
    french: bool,
    floating: bool,
    request: Option<Uuid>,
) -> Reply<serde_json::Value> {
    let bar = &state.effects.toolbar;
    let _guard = bar.window.lock().await;
    let account = node(&state).await?;
    let (_, ids, audio) = account.screen_audience(room, session).map_err(error)?;
    let previous = *bar.current.lock().unwrap();
    let start = previous
        .filter(|c| c.room == room)
        .map(|c| c.start)
        .unwrap_or_else(Instant::now);
    *bar.current.lock().unwrap() = Some(Live {
        room,
        session,
        request,
        start,
        count: ids.len(),
        audio,
        french,
        protected: previous.is_none_or(|c| c.protected),
    });
    if previous.is_none_or(|c| c.french != french) {
        bar.set_menu(true, french);
    }
    let mut protection = true;
    let mut available = true;
    if floating
        && !app
            .get_webview_window("main")
            .is_some_and(|w| w.is_focused().unwrap_or(false))
    {
        let window = match app.get_webview_window(LABEL) {
            Some(w) => Some(w),
            None => {
                let mut builder = tauri::WebviewWindowBuilder::new(
                    &app,
                    LABEL,
                    tauri::WebviewUrl::App("share-toolbar.html".into()),
                )
                .title("Ochat")
                .inner_size(328., 44.)
                .decorations(false)
                .focused(false)
                .visible(false)
                .skip_taskbar(true)
                .resizable(false)
                .always_on_top(true)
                .on_navigation(capture_permissions::trusted_url);
                if let Ok(Some(m)) = app.primary_monitor() {
                    let rect = m.work_area();
                    builder = builder.position(
                        (f64::from(rect.position.x) + (f64::from(rect.size.width) / 2.))
                            / m.scale_factor()
                            - 164.,
                        f64::from(rect.position.y) / m.scale_factor() + 14.,
                    );
                }
                builder.build().ok()
            }
        };
        if let Some(w) = window {
            // ScreenCaptureKit excludes the Ochat process. A system WebView
            // picker has no such filter, even when running on the same Mac.
            #[cfg(target_os = "macos")]
            {
                protection =
                    request.is_some_and(|id| state.effects.screen_sources.excludes_app_windows(id));
            }
            #[cfg(not(target_os = "macos"))]
            {
                protection = cfg!(windows) && w.set_content_protected(true).is_ok();
            }
            if let Some(live) = bar
                .current
                .lock()
                .unwrap()
                .as_mut()
                .filter(|l| l.session == session)
            {
                live.protected = protection;
            }
            if account.screen_audience(room, session).is_ok()
                && bar
                    .current
                    .lock()
                    .unwrap()
                    .is_some_and(|live| live.session == session)
                && !app
                    .get_webview_window("main")
                    .is_some_and(|w| w.is_focused().unwrap_or(false))
            {
                if !w.is_visible().unwrap_or(false) {
                    available = w.show().is_ok();
                }
            }
        } else {
            available = false;
        }
    } else if let Some(w) = app.get_webview_window(LABEL) {
        if w.is_visible().unwrap_or(false) {
            let _ = w.hide();
        }
    }
    Ok(serde_json::json!({"ids":ids,"protected":protection,"available":available}))
}

#[tauri::command]
pub fn end_share_toolbar(app: tauri::AppHandle, state: State<'_, DesktopState>, session: Uuid) {
    state.effects.toolbar.close(&app, Some(session));
}

#[tauri::command]
pub fn share_toolbar_status(state: State<'_, DesktopState>) -> Option<serde_json::Value> {
    let current = *state.effects.toolbar.current.lock().unwrap();
    current.map(|c|serde_json::json!({"session":c.session,"count":c.count,"audio":c.audio,
        "audioAvailable":cfg!(windows),"seconds":c.start.elapsed().as_secs(),"french":c.french,"protected":c.protected}))
}

pub fn stop_from_tray(app: &tauri::AppHandle) {
    let state = app.state::<DesktopState>();
    let current = *state.effects.toolbar.current.lock().unwrap();
    if let Some(c) = current {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let _ = stop(&app, c).await;
        });
    }
}
async fn stop(app: &tauri::AppHandle, c: Live) -> Reply<()> {
    let state = app.state::<DesktopState>();
    let account = node(&state).await?;
    let (screen, _, _) = account.screen_audience(c.room, c.session).map_err(error)?;
    account.stop_visual(c.room, screen).map_err(error)?;
    state.effects.toolbar.close(app, Some(c.session));
    if let Some(request) = c.request {
        stop_linux_screen(state, request);
    }
    app.emit_to(
        "main",
        "ochat",
        serde_json::json!({"type":"share_toolbar","session":c.session,"action":"stop"}),
    )
    .map_err(error)
}

#[tauri::command]
pub async fn share_toolbar_action(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    session: Uuid,
    action: String,
) -> Reply<()> {
    let c = state
        .effects
        .toolbar
        .current
        .lock()
        .unwrap()
        .filter(|c| c.session == session)
        .ok_or("Share ended")?;
    match action.as_str() {
        "stop" => stop(&app, c).await,
        "audio" | "viewers" | "open" => {
            if action != "audio" || !c.audio {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.unminimize();
                    let _ = w.set_focus();
                }
            }
            app.emit_to(
                "main",
                "ochat",
                serde_json::json!({"type":"share_toolbar","session":session,"action":action}),
            )
            .map_err(error)
        }
        "compact" | "expand" => {
            if let Some(w) = app.get_webview_window(LABEL) {
                let width = if action == "compact" { 208. } else { 328. };
                w.set_size(tauri::LogicalSize::new(width, 44.))
                    .map_err(error)?;
            }
            Ok(())
        }
        _ => Err("Unknown sharing action".into()),
    }
}

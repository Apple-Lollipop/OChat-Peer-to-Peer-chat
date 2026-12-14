use super::*;
use serde::Deserialize;
#[cfg(desktop)]
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
};

fn trusted_main(window: &tauri::Webview) -> Reply<()> {
    if window.label() != "main"
        || !window
            .url()
            .is_ok_and(|url| capture_permissions::trusted_url(&url))
    {
        return Err("This command belongs to the main window".into());
    }
    Ok(())
}

#[cfg(desktop)]
pub fn close_controls(app: &tauri::AppHandle, state: &DesktopState) {
    state.effects.viewer.close(app);
    state.effects.toolbar.close(app, None);
    shortcuts::clear(app);
    state.shortcuts_paused.store(false, Ordering::Release);
}

#[cfg(desktop)]
struct TrayLabels {
    open: MenuItem<tauri::Wry>,
    quit: MenuItem<tauri::Wry>,
    stop: MenuItem<tauri::Wry>,
}

#[cfg(desktop)]
fn tray_labels(french: bool) -> [&'static str; 3] {
    if french {
        ["Ouvrir Ochat", "Quitter Ochat", "Arrêter le partage"]
    } else {
        ["Open Ochat", "Quit Ochat", "Stop sharing"]
    }
}

#[cfg(desktop)]
pub fn sync_language(app: &tauri::AppHandle, french: bool) {
    if let Some(menu) = app.try_state::<TrayLabels>() {
        let [open, quit, stop] = tray_labels(french);
        let _ = menu.open.set_text(open);
        let _ = menu.quit.set_text(quit);
        let _ = menu.stop.set_text(stop);
    }
}

#[cfg(desktop)]
pub fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let [open_label, quit_label, stop_label] = tray_labels(locale::system_french());
    let open = MenuItem::with_id(app, "desktop-open", open_label, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "desktop-quit", quit_label, true, None::<&str>)?;
    let stop = MenuItem::with_id(app, "desktop-stop-share", stop_label, false, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &stop, &quit])?;
    app.state::<DesktopState>()
        .effects
        .toolbar
        .menu(stop.clone());
    app.manage(TrayLabels { open, quit, stop });
    let mut tray = TrayIconBuilder::with_id("ochat-desktop")
        .tooltip("Ochat")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "desktop-open" => {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.unminimize();
                    let _ = w.set_focus();
                }
            }
            "desktop-quit" => app.exit(0),
            "desktop-stop-share" => share_toolbar::stop_from_tray(app),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    // Ochat remains usable if the desktop has no notification area.
    let _ = tray.build(app);
    Ok(())
}

#[tauri::command]
pub async fn save_workspace(
    webview: tauri::Webview,
    state: State<'_, DesktopState>,
    workspace: ochat_core::settings::WorkspaceOptions,
) -> Reply<ochat_core::settings::WorkspaceOptions> {
    trusted_main(&webview)?;
    workspace.validate().map_err(error)?;
    let _guard = state.account_guard.lock().await;
    let account = node(&state).await?;
    let mut next = account.settings();
    next.workspace = workspace.clone();
    account.update_settings(next).await.map_err(error)?;
    #[cfg(desktop)]
    sync_language(webview.app_handle(), locale::french(&account.settings()));
    Ok(workspace)
}

#[derive(Clone, Serialize, Deserialize)]
pub struct TransferRecord {
    pub room: Uuid,
    pub id: Uuid,
    pub peer: String,
    pub name: String,
    pub file_name: String,
    pub channel: Option<Uuid>,
    pub outgoing: bool,
    pub bytes: u64,
    pub total: u64,
    pub status: String,
    pub updated: u64,
}
pub fn record(vault: &Vault, event: &Event) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let record = match event {
        Event::FileOffered {
            room,
            peer,
            name,
            offer,
            outgoing,
            ..
        } => {
            if vault
                .get::<TransferRecord>(&format!("desktop_transfer/{room}/{}/{peer}", offer.id))
                .ok()
                .flatten()
                .is_some_and(|r| matches!(r.status.as_str(), "sent" | "received" | "declined"))
            {
                return;
            }
            Some(TransferRecord {
                room: *room,
                id: offer.id,
                peer: peer.clone(),
                name: name.clone(),
                file_name: offer.name.clone(),
                channel: offer.channel,
                outgoing: *outgoing,
                bytes: 0,
                total: offer.size,
                status: "offered".into(),
                updated: now,
            })
        }
        Event::FileDecision {
            room,
            id,
            peer,
            name,
            accepted: false,
            ..
        } if *peer != vault.identity().public().to_string() => {
            // The original outgoing offer belongs to us. Keep each recipient's
            // decision in a separate record without changing the others.
            let base = format!("desktop_transfer/{room}/{id}");
            let previous = vault
                .get::<TransferRecord>(&format!("{base}/{peer}"))
                .ok()
                .flatten();
            if previous
                .as_ref()
                .is_some_and(|r| !r.outgoing || r.status == "sent")
            {
                return;
            }
            previous
                .or_else(|| {
                    vault
                        .get::<TransferRecord>(&format!("{base}/{}", vault.identity().public()))
                        .ok()
                        .flatten()
                })
                .map(|r| TransferRecord {
                    peer: peer.clone(),
                    name: name.clone(),
                    status: "declined".into(),
                    updated: now,
                    ..r
                })
        }
        Event::Transfer {
            room,
            id,
            peer,
            name,
            channel,
            bytes,
            total,
            status,
        } => {
            let key = format!("desktop_transfer/{room}/{id}/{peer}");
            let old = vault.get::<TransferRecord>(&key).ok().flatten();
            if old.as_ref().is_some_and(|r| r.status == "declined") {
                return;
            }
            if matches!(status.as_str(), "sending" | "receiving")
                && old
                    .as_ref()
                    .is_some_and(|r| now.saturating_sub(r.updated) < 2000)
            {
                return;
            }
            let offer = vault
                .get::<TransferRecord>(&format!(
                    "desktop_transfer/{room}/{id}/{}",
                    vault.identity().public()
                ))
                .ok()
                .flatten();
            let original = old.or(offer);
            Some(TransferRecord {
                room: *room,
                id: *id,
                peer: peer.clone(),
                name: name.clone(),
                channel: *channel,
                file_name: original
                    .as_ref()
                    .map(|r| r.file_name.clone())
                    .unwrap_or_else(|| "File".into()),
                outgoing: original.as_ref().is_some_and(|r| r.outgoing),
                bytes: *bytes,
                total: *total,
                status: status.clone(),
                updated: now,
            })
        }
        _ => None,
    };
    if let Some(record) = record {
        let _ = vault.put(
            &format!(
                "desktop_transfer/{}/{}/{}",
                record.room, record.id, record.peer
            ),
            &record,
        );
        if let Ok(mut records) = vault.list::<TransferRecord>("desktop_transfer/") {
            if records.len() > 1000 {
                records.sort_by_key(|r| r.updated);
                for r in records.iter().take(records.len() - 1000) {
                    let _ = vault
                        .delete_prefix(&format!("desktop_transfer/{}/{}/{}", r.room, r.id, r.peer));
                }
            }
        }
    }
}
#[tauri::command]
pub async fn transfer_history(
    webview: tauri::Webview,
    state: State<'_, DesktopState>,
) -> Reply<Vec<TransferRecord>> {
    trusted_main(&webview)?;
    let mut records = vault(&state)
        .await?
        .list::<TransferRecord>("desktop_transfer/")
        .map_err(error)?;
    records.sort_by_key(|r| std::cmp::Reverse(r.updated));
    for record in &mut records {
        if matches!(record.status.as_str(), "sending" | "receiving") {
            record.status = "paused".into();
        }
    }
    Ok(records)
}
pub fn download_path(account: &Vault, room: Uuid, peer: &str, id: Uuid) -> Reply<Option<PathBuf>> {
    let prefix = format!("desktop_download/{room}/{id}");
    if let Some(path) = account.get(&format!("{prefix}/{peer}")).map_err(error)? {
        return Ok(Some(path));
    }
    // Older builds stored one path per file ID. Reuse it only when the
    // transfer log unambiguously attributes that file to this sender.
    let legacy: Option<PathBuf> = account.get(&prefix).map_err(error)?;
    if legacy.is_none() {
        return Ok(None);
    }
    let records = account
        .list::<TransferRecord>(&format!("desktop_transfer/{room}/{id}/"))
        .map_err(error)?;
    Ok(legacy.filter(|_| matches!(records.as_slice(), [r] if !r.outgoing && r.peer == peer && r.status == "received")))
}

#[test]
fn download_paths_never_cross_senders_and_unambiguous_legacy_paths_still_work() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, _) = Vault::create(dir.path(), "Test", "temporary transfer test").unwrap();
    let room = Uuid::new_v4();
    let id = Uuid::new_v4();
    let key = format!("desktop_download/{room}/{id}");
    let path = |peer| download_path(&vault, room, peer, id).unwrap();
    vault.put(&key, &PathBuf::from("legacy")).unwrap();
    let event = |peer: &str, status: &str| Event::Transfer {
        room,
        id,
        peer: peer.to_owned(),
        name: peer.to_owned(),
        channel: None,
        bytes: 4,
        total: 4,
        status: status.to_owned(),
    };
    record(&vault, &event("alice", "received"));
    assert_eq!(path("alice"), Some(PathBuf::from("legacy")));
    assert_eq!(path("bob"), None);
    record(&vault, &event("bob", "declined"));
    record(&vault, &event("bob", "paused"));
    assert_eq!(
        vault
            .get::<TransferRecord>(&format!("desktop_transfer/{room}/{id}/bob"))
            .unwrap()
            .unwrap()
            .status,
        "declined"
    );
    assert_eq!(path("alice"), None);
    vault
        .put(&format!("{key}/alice"), &PathBuf::from("verified"))
        .unwrap();
    assert_eq!(path("alice"), Some(PathBuf::from("verified")));
    assert_eq!(path("bob"), None);
}

#[cfg(desktop)]
#[tauri::command]
pub async fn reveal_download(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    state: State<'_, DesktopState>,
    room: Uuid,
    peer: String,
    id: Uuid,
) -> Reply<()> {
    trusted_main(&webview)?;
    use tauri_plugin_opener::OpenerExt;
    let account = vault(&state).await?;
    let path = download_path(&account, room, &peer, id)?
        .ok_or("This file is stored inside Ochat. Use the save button on its message first")?;
    app.opener().reveal_item_in_dir(path).map_err(error)
}

#[cfg(desktop)]
pub fn on_event(app: &tauri::AppHandle, event: &tauri::RunEvent) {
    // A hidden main window must remain reachable through the macOS Dock.
    #[cfg(target_os = "macos")]
    if let tauri::RunEvent::Reopen { .. } = event {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }
    if matches!(event,tauri::RunEvent::WindowEvent{label,event:tauri::WindowEvent::Destroyed,..} if label=="visual-viewer")
    {
        app.state::<DesktopState>().effects.viewer.destroyed();
    }
    if let tauri::RunEvent::WindowEvent {
        label,
        event: tauri::WindowEvent::CloseRequested { api, .. },
        ..
    } = event
    {
        if label == "main" {
            // A hidden share toolbar or a detached viewer keeps the event loop
            // alive after the last visible window closes. Quit the whole app.
            api.prevent_close();
            app.exit(0);
        }
    }
    if matches!(
        event,
        tauri::RunEvent::WindowEvent {
            event: tauri::WindowEvent::Focused(false),
            ..
        }
    ) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let state = app.state::<DesktopState>();
            if let Some(session) = state.session.lock().await.as_ref() {
                session.node.release_to_talk();
            }
        });
    }
}

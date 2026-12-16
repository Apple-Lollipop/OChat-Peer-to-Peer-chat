use ochat_core::audio;
#[cfg(desktop)]
use ochat_core::notifications::MessageSoundGate;
use ochat_core::{
    Event, Snapshot, emoji::EmojiEdit, hub::ChatHub as ChatNode, settings::Settings, vault::Vault,
};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU32};
use std::{
    path::PathBuf,
    sync::{
        Arc, Mutex as SyncMutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
use tauri::{Emitter, Manager, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;
#[cfg(desktop)]
use tauri_plugin_notification::NotificationExt;
use tokio::sync::Mutex;
use uuid::Uuid;
mod account_recovery_commands;
#[cfg(target_os = "android")]
mod android_notifications;
mod backup_selection;
#[cfg(target_os = "ios")]
mod ios_documents;
#[cfg(mobile)]
mod mobile_documents;
use account_recovery_commands::*;
mod capture_permissions;
mod channel_commands;
mod command_access;
mod community_commands;
mod desktop;
mod discord_commands;
#[cfg(target_os = "ios")]
mod ios_audio;
#[cfg(any(target_os = "ios", test))]
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
mod ios_notifications;
#[cfg(target_os = "ios")]
mod ios_privacy;
#[cfg(target_os = "ios")]
mod ios_ring;
#[cfg(all(target_os = "ios", target_abi = "sim"))]
mod ios_smoke;
#[cfg(any(target_os = "ios", test))]
mod ios_visual;
mod locale;
use discord_commands::*;
#[cfg(desktop)]
mod taskbar;
use channel_commands::*;
use community_commands::*;
use desktop::*;
mod media_commands;
mod risibank_commands;
use risibank_commands::*;
#[cfg(target_os = "android")]
mod android_projection;
mod library_commands;
mod photo_commands;
use library_commands::*;
use photo_commands::*;
mod linux_screen;
use linux_screen::*;
#[cfg(desktop)]
mod screen_sources;
#[cfg(desktop)]
use screen_sources::*;
#[cfg(target_os = "android")]
mod android_audio;
#[cfg(any(mobile, test))]
mod mobile_alerts;
#[cfg(any(mobile, test))]
mod mobile_audio;
#[cfg(any(mobile, test))]
mod mobile_resume;
mod voice_message_commands;
use voice_message_commands::*;
mod chat_media_commands;
#[cfg(desktop)]
mod share_toolbar;
#[cfg(desktop)]
mod shortcut_keys;
#[cfg(desktop)]
mod shortcuts;
mod spellcheck;
#[cfg(desktop)]
mod viewer;
use chat_media_commands::*;
use media_commands::*;
type Reply<T> = Result<T, String>;
#[cfg(desktop)]
#[tauri::command]
async fn check_for_updates(
    state: State<'_, DesktopState>,
) -> Reply<ochat_core::updates::UpdateInfo> {
    node(&state).await?;
    ochat_core::updates::check().await.map_err(error)
}
#[tauri::command]
fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}
#[cfg(target_os = "android")]
struct AndroidNetwork(tauri::plugin::PluginHandle<tauri::Wry>);

#[cfg(target_os = "android")]
#[tauri::command]
async fn local_network_access(
    state: State<'_, DesktopState>,
    network: State<'_, AndroidNetwork>,
    request: bool,
) -> Reply<bool> {
    let account = node(&state).await?;
    let settings = account.settings();
    let command = if request && !settings.tor_enabled && !settings.relay_only {
        "requestLocalAccess"
    } else {
        "localStatus"
    };
    let available: bool = network
        .0
        .run_mobile_plugin_async(command, serde_json::json!({}))
        .await
        .map_err(error)?;
    if available && command == "requestLocalAccess" {
        account.network_change().await;
    }
    Ok(available)
}
fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}
struct Session {
    node: Arc<ChatNode>,
    vault: Arc<Vault>,
    bridge: tauri::async_runtime::JoinHandle<()>,
    #[cfg(mobile)]
    notification_session: Uuid,
}
struct TestRun {
    phase: Arc<AtomicU8>,
    speaking: Arc<AtomicBool>,
    cancel: Arc<AtomicBool>,
    level: Arc<AtomicU32>,
    running: Arc<AtomicBool>,
}
#[derive(Default)]
struct Effects {
    discord_gate: ochat_core::discord_webhook::Gate,
    discord_cancel: SyncMutex<tokio_util::sync::CancellationToken>,
    linux_screen: SyncMutex<Option<linux_screen::Capture>>,
    #[cfg(any(target_os = "ios", test))]
    ios_camera: SyncMutex<Option<linux_screen::Capture>>,
    #[cfg(desktop)]
    screen_sources: screen_sources::Screens,
    capture_permissions: capture_permissions::CapturePermissions,
    #[cfg(desktop)]
    viewer: viewer::Viewer,
    #[cfg(desktop)]
    toolbar: share_toolbar::Toolbar,
    preview_epoch: AtomicU64,
    image_epoch: AtomicU64,
    #[cfg(desktop)]
    desktop_gate: SyncMutex<MessageSoundGate>,
    view: SyncMutex<(Option<Uuid>, Option<Uuid>, bool)>,
    #[cfg(desktop)]
    ring: SyncMutex<Option<(Uuid, Uuid, Arc<AtomicBool>)>>,
    #[cfg(desktop)]
    last_ping: SyncMutex<MessageSoundGate>,
    #[cfg(desktop)]
    ping: SyncMutex<Option<Arc<AtomicBool>>>,
    cue_preview: SyncMutex<Option<Arc<AtomicBool>>>,
    test: SyncMutex<Option<TestRun>>,
    recording: SyncMutex<Option<voice_message_commands::Recording>>,
    recording_epoch: AtomicU64,
}
impl Effects {
    #[cfg(any(mobile, test))]
    fn sharing_screen(&self) -> bool {
        self.linux_screen
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|capture| !capture.cancel.is_cancelled())
    }

    #[cfg(any(mobile, test))]
    fn alert_settings(&self, settings: Settings) -> Settings {
        mobile_alerts::alert_settings(settings, self.sharing_screen())
    }

    #[cfg(desktop)]
    fn stop_ring(&self) {
        if let Some((_, _, cancel)) = self.ring.lock().unwrap().take() {
            cancel.store(true, Ordering::Release);
        }
    }
    fn stop_test(&self) {
        self.recording_epoch.fetch_add(1, Ordering::SeqCst);
        self.stop_local_audio();
    }
    fn stop_local_audio(&self) {
        self.recording.lock().unwrap().take();
        if let Some(test) = self.test.lock().unwrap().take() {
            test.cancel.store(true, Ordering::Release);
        }
    }
    fn stop_all(&self) {
        #[cfg(any(target_os = "ios", test))]
        if let Some(capture) = self.ios_camera.lock().unwrap().take() {
            capture.stop();
        }
        if let Some(capture) = self.linux_screen.lock().unwrap().take() {
            capture.stop();
        }
        self.capture_permissions.clear();
        self.discord_cancel.lock().unwrap().cancel();
        self.preview_epoch.fetch_add(1, Ordering::SeqCst);
        self.image_epoch.fetch_add(1, Ordering::SeqCst);
        *self.view.lock().unwrap() = (None, None, false);
        self.stop_test();
        if let Some(cancel) = self.cue_preview.lock().unwrap().take() {
            cancel.store(true, Ordering::Release);
        }
        #[cfg(desktop)]
        self.stop_desktop();
    }
    #[cfg(desktop)]
    fn stop_desktop(&self) {
        self.screen_sources.clear();
        self.stop_ring();
        if let Some(cancel) = self.ping.lock().unwrap().take() {
            cancel.store(true, Ordering::Release);
        }
    }
    #[cfg(desktop)]
    fn event(&self, event: &Event, node: &Arc<ChatNode>, app: &tauri::AppHandle) {
        self.viewer.event(app, event, node);
        let settings = node.settings();
        let settings = match event {
            Event::Message { room, channel, .. } => settings.for_channel(*room, *channel),
            _ => settings,
        };
        if let Event::Message {
            channel,
            id,
            peer,
            room,
            name,
            text,
            mentions,
            ..
        } = event
        {
            let snapshot = node
                .snapshots()
                .into_iter()
                .find(|s| s.room.as_ref().is_some_and(|r| r.id == *room));
            let mentioned = mentions.iter().any(|m| m.peer == node.id());
            let direct = snapshot
                .as_ref()
                .and_then(|s| s.room.as_ref())
                .is_some_and(|r| r.capacity == 2);
            let focused = app
                .get_webview_window("main")
                .is_some_and(|w| w.is_focused().unwrap_or(false));
            let (visible, visible_channel, reading) = *self.view.lock().unwrap();
            let enabled = settings.desktop_notifications
                && peer != &node.id()
                && !(focused && reading && visible == Some(*room) && visible_channel == *channel)
                && ochat_core::notifications::room_allows(
                    &settings, *room, direct, mentioned, false,
                );
            if self
                .desktop_gate
                .lock()
                .unwrap()
                .consider(*id, peer, &node.id(), true, enabled)
            {
                let room_name = snapshot
                    .and_then(|s| s.room)
                    .map(|r| r.name)
                    .unwrap_or_else(|| "Ochat".into());
                let (title, body) = ochat_core::notifications::desktop_message(
                    &settings,
                    *room,
                    name,
                    &room_name,
                    text,
                    mentioned,
                    locale::french(&settings),
                );
                let _ = app.notification().builder().title(title).body(body).show();
            }
        }
        match event {
            Event::RoomState { snapshot } => {
                if snapshot.call.is_some() || snapshot.voice {
                    self.stop_test();
                }
                let ringing = snapshot
                    .call
                    .as_ref()
                    .filter(|c| {
                        c.status == "incoming"
                            && snapshot.room.as_ref().is_some_and(|r| {
                                ochat_core::notifications::room_ringtone(&settings, r.id)
                            })
                    })
                    .map(|c| c.id);
                let Some(room) = snapshot.room.as_ref().map(|r| r.id) else {
                    return;
                };
                let owner = self.ring.lock().unwrap().as_ref().map(|(_, room, _)| *room);
                if owner.is_some_and(|id| id != room) && ringing.is_none() {
                    return;
                }
                let current = self.ring.lock().unwrap().as_ref().map(|(id, _, _)| *id);
                if ringing != current {
                    self.stop_ring();
                    if let Some(id) = ringing {
                        let cancel = Arc::new(AtomicBool::new(false));
                        *self.ring.lock().unwrap() = Some((id, room, cancel.clone()));
                        output_sound(app.clone(), settings.clone(), cancel, true);
                    }
                }
            }
            Event::Message {
                id,
                peer,
                room,
                mentions,
                ..
            } if self.last_ping.lock().unwrap().consider(
                *id,
                peer,
                &node.id(),
                true,
                ochat_core::notifications::room_sound(
                    &settings,
                    *room,
                    node.snapshots().iter().any(|s| {
                        s.room
                            .as_ref()
                            .is_some_and(|r| r.id == *room && r.capacity == 2)
                    }),
                    mentions.iter().any(|m| m.peer == node.id()),
                ),
            ) =>
            {
                if !node.play_ping() && self.ring.lock().unwrap().is_none() {
                    let cancel = Arc::new(AtomicBool::new(false));
                    if let Some(old) = self.ping.lock().unwrap().replace(cancel.clone()) {
                        old.store(true, Ordering::Release);
                    }
                    output_sound(app.clone(), settings, cancel, false);
                }
            }
            Event::FileOffered {
                room,
                peer,
                offer,
                outgoing: false,
                ..
            } => {
                let settings = node.settings().for_channel(*room, offer.channel);
                let direct = node.snapshots().iter().any(|snapshot| {
                    snapshot
                        .room
                        .as_ref()
                        .is_some_and(|value| value.id == *room && value.capacity == 2)
                });
                let enabled =
                    ochat_core::notifications::room_sound(&settings, *room, direct, false);
                if self.last_ping.lock().unwrap().consider(
                    offer.id,
                    peer,
                    &node.id(),
                    true,
                    enabled,
                ) && !node.play_file_cue()
                    && self.ring.lock().unwrap().is_none()
                {
                    let cancel = Arc::new(AtomicBool::new(false));
                    if let Some(old) = self.ping.lock().unwrap().replace(cancel.clone()) {
                        old.store(true, Ordering::Release);
                    }
                    tauri::async_runtime::spawn_blocking(move || {
                        let _ = audio::play_output(
                            audio::file_notification_samples(),
                            settings.audio,
                            settings.sound_volume,
                            cancel,
                            false,
                        );
                    });
                }
            }
            Event::CallEnded { room, .. } => {
                if self
                    .ring
                    .lock()
                    .unwrap()
                    .as_ref()
                    .is_some_and(|(_, owner, _)| Some(*owner) == *room)
                {
                    self.stop_ring();
                }
            }
            Event::RoomDeleted { room } | Event::RoomForgotten { room } => {
                if self
                    .ring
                    .lock()
                    .unwrap()
                    .as_ref()
                    .is_some_and(|(_, owner, _)| owner == room)
                {
                    self.stop_ring();
                }
            }
            _ => {}
        }
    }
}
#[cfg(desktop)]
fn output_sound(app: tauri::AppHandle, settings: Settings, cancel: Arc<AtomicBool>, ring: bool) {
    std::thread::spawn(move || {
        if let Err(e) = audio::play_output(
            audio::notification_samples(ring),
            settings.audio,
            settings.sound_volume,
            cancel.clone(),
            ring,
        ) {
            if !cancel.load(Ordering::Acquire) {
                let _=app.emit_to("main","ochat",serde_json::json!({"type":"notice","text":format!("Could not play notification sound: {e:#}")}));
            }
        }
    });
}
#[derive(Default)]
struct DesktopState {
    #[cfg(desktop)]
    shortcut_transition: SyncMutex<()>,
    #[cfg(desktop)]
    held_shortcuts: SyncMutex<std::collections::HashSet<u32>>,
    #[cfg(desktop)]
    shortcuts: SyncMutex<Vec<(tauri_plugin_global_shortcut::Shortcut, bool)>>,
    #[cfg(desktop)]
    shortcuts_paused: AtomicBool,
    #[cfg(desktop)]
    shortcut_pause_epoch: AtomicU64,
    account_guard: Mutex<()>,
    session: Mutex<Option<Session>>,
    effects: Arc<Effects>,
    pending_backup: Mutex<backup_selection::Selection>,
    pending_reset: Mutex<Option<account_recovery_commands::ResetConfirmation>>,
}
async fn node(state: &DesktopState) -> Reply<Arc<ChatNode>> {
    state
        .session
        .lock()
        .await
        .as_ref()
        .map(|s| s.node.clone())
        .ok_or_else(|| "Unlock your account first".into())
}
async fn vault(state: &DesktopState) -> Reply<Arc<Vault>> {
    state
        .session
        .lock()
        .await
        .as_ref()
        .map(|s| s.vault.clone())
        .ok_or_else(|| "Unlock your account first".into())
}
fn directory(app: &tauri::AppHandle) -> Reply<PathBuf> {
    #[cfg(desktop)]
    if let Some(path) = std::env::var_os("OCHAT_PROFILE_DIR") {
        return Ok(PathBuf::from(path));
    }
    Ok(app.path().app_data_dir().map_err(error)?.join("profile-v2"))
}
#[derive(Serialize)]
struct AccountReply {
    shortcut_error: Option<String>,
    snapshot: Snapshot,
    settings: Settings,
    rooms: Vec<ochat_core::network_exports::RoomView>,
    recovery_key: Option<String>,
}
async fn attach(
    app: tauri::AppHandle,
    state: &DesktopState,
    vault: Vault,
    recovery_key: Option<String>,
) -> Reply<AccountReply> {
    let vault = Arc::new(vault);
    // The caller holds account_guard for the whole transition. Never block
    // session readers behind a cold vault scan or a native window operation.
    if state.session.lock().await.is_some() {
        return Err("Lock the current account first".into());
    }
    #[cfg(target_os = "android")]
    state.pending_backup.lock().await.take();
    let node = ChatNode::start_with_vault(vault.clone())
        .await
        .map_err(|e| format!("{e:#}"))?;
    if recovery_key.is_none() {
        unlock_progress(&app, "desktop");
    }
    #[cfg(desktop)]
    let shortcut_error = {
        native_theme(&app, &node.settings().theme)?;
        desktop::sync_language(&app, locale::french(&node.settings()));
        shortcuts::install(&app, &node.settings()).err()
    };
    #[cfg(mobile)]
    let shortcut_error = None;
    let mut events = node.subscribe();
    #[cfg(mobile)]
    let mut requests = mobile_alerts::FriendRequests::new(&node);
    #[cfg(target_os = "android")]
    let notification_session = android_notifications::begin(&app, &node).await;
    #[cfg(target_os = "ios")]
    let notification_session = ios_notifications::begin(&node.settings());
    let effects = state.effects.clone();
    let bridge_node = node.clone();
    let bridge_vault = vault.clone();
    #[cfg(target_os = "ios")]
    let mut ringer = ios_ring::Ringer::new(app.clone(), Arc::downgrade(&node));
    let bridge = tauri::async_runtime::spawn(async move {
        #[cfg(target_os = "android")]
        let mut calls = android_notifications::Calls::default();
        #[cfg(target_os = "ios")]
        let mut alerts = ios_notifications::Alerts::default();
        loop {
            match events.recv().await {
                Ok(event) => {
                    #[cfg(target_os = "ios")]
                    ringer.event(&event);
                    match &event {
                        Event::VisualTick { .. } | Event::VisualKeyframe { .. } => {}
                        Event::VisualFrame { .. } | Event::VisualPacket { .. } => {
                            #[cfg(target_os = "ios")]
                            if ios_audio::backgrounded() {
                                continue;
                            }
                            #[cfg(desktop)]
                            effects.viewer.route(&app, &event)
                        }
                        _ => {
                            desktop::record(&bridge_vault, &event);
                            #[cfg(any(target_os = "android", target_os = "ios"))]
                            if matches!(&event, Event::RoomState { snapshot } if snapshot.voice || snapshot.call.is_some())
                            {
                                effects.stop_local_audio();
                            }
                            #[cfg(desktop)]
                            effects.event(&event, &bridge_node, &app);
                            #[cfg(target_os = "ios")]
                            alerts.event(
                                &bridge_node,
                                &effects,
                                notification_session,
                                &mut requests,
                                &event,
                            );
                            #[cfg(target_os = "android")]
                            android_notifications::event(
                                &app,
                                &bridge_node,
                                &effects,
                                notification_session,
                                &mut calls,
                                &mut requests,
                                &event,
                            )
                            .await;
                        }
                    }
                    let _ = app.emit_to("main", "ochat", event);
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                    #[cfg(target_os = "android")]
                    calls
                        .refresh(&app, &bridge_node, notification_session)
                        .await;
                    #[cfg(target_os = "ios")]
                    {
                        ringer.refresh();
                        alerts.refresh(&bridge_node, notification_session);
                    }
                    let _=app.emit_to("main","ochat",serde_json::json!({"type":"notice","text":"The interface fell behind. Reload the room history to see saved messages."}));
                }
                Err(_) => break,
            }
        }
    });
    let reply = AccountReply {
        shortcut_error,
        snapshot: node.snapshot(),
        settings: node.settings(),
        rooms: node.archived_rooms().map_err(error)?,
        recovery_key,
    };
    *state.effects.discord_cancel.lock().unwrap() = tokio_util::sync::CancellationToken::new();
    *state.session.lock().await = Some(Session {
        node,
        vault,
        bridge,
        #[cfg(mobile)]
        notification_session,
    });
    Ok(reply)
}
#[tauri::command]
fn account_status(app: tauri::AppHandle) -> Reply<bool> {
    Ok(Vault::exists(&directory(&app)?))
}
#[tauri::command]
async fn create_account(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    name: String,
    password: String,
) -> Reply<AccountReply> {
    let _guard = state.account_guard.lock().await;
    if state.session.lock().await.is_some() {
        return Err("Lock the current account first".into());
    }
    let dir = directory(&app)?;
    let (vault, key) =
        tauri::async_runtime::spawn_blocking(move || Vault::create(&dir, &name, &password))
            .await
            .map_err(error)?
            .map_err(|e| format!("{e:#}"))?;
    attach(app, &state, vault, Some(key)).await
}
fn unlock_progress(app: &tauri::AppHandle, stage: &'static str) {
    // Coarse stages only. No account information is sent to other windows.
    let _ = app.emit_to(
        "main",
        "ochat",
        serde_json::json!({"type":"unlock_progress", "stage":stage}),
    );
}
#[tauri::command]
async fn unlock_account(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    password: String,
) -> Reply<AccountReply> {
    let _guard = state.account_guard.lock().await;
    if state.session.lock().await.is_some() {
        return Err("Lock the current account first".into());
    }
    let dir = directory(&app)?;
    let password = zeroize::Zeroizing::new(password);
    let vault = tauri::async_runtime::spawn_blocking(move || Vault::unlock(&dir, &password))
        .await
        .map_err(error)?
        .map_err(|e| format!("{e:#}"))?;
    unlock_progress(&app, "profile");
    attach(app, &state, vault, None).await
}
#[tauri::command]
async fn lock_account(_app: tauri::AppHandle, state: State<'_, DesktopState>) -> Reply<()> {
    #[cfg(desktop)]
    let app = _app;
    #[cfg(desktop)]
    desktop::close_controls(&app, &state);
    let _guard = state.account_guard.lock().await;
    state.effects.stop_all();
    #[cfg(target_os = "ios")]
    let _ = mobile_audio::route(&_app, None, None, false).await;
    #[cfg(target_os = "android")]
    android_audio::release_all(&_app).await;
    #[cfg(desktop)]
    let _ = app.notification().remove_all_active();
    #[cfg(target_os = "android")]
    android_notifications::end(&_app).await;
    #[cfg(target_os = "ios")]
    ios_notifications::clear(true);
    let session = state.session.lock().await.take();
    #[cfg(desktop)]
    desktop::sync_language(&app, locale::system_french());
    #[cfg(desktop)]
    let _ = taskbar::apply(&app, 0);
    if let Some(s) = session {
        s.bridge.abort();
        s.node.close().await;
    }
    Ok(())
}
#[tauri::command]
async fn reveal_key(state: State<'_, DesktopState>, password: String) -> Reply<String> {
    #[cfg(mobile)]
    if state.effects.sharing_screen() {
        let french = locale::french(&node(&state).await?.settings());
        return Err(locale::text(
            french,
            "Stop screen sharing before displaying your recovery key.",
            "Arrêtez le partage d’écran avant d’afficher votre clé de récupération.",
        )
        .into());
    }
    let vault = vault(&state).await?;
    tauri::async_runtime::spawn_blocking(move || vault.reveal_key(&password))
        .await
        .map_err(error)?
        .map_err(error)
}
#[tauri::command]
async fn change_password(
    state: State<'_, DesktopState>,
    old_password: String,
    new_password: String,
) -> Reply<()> {
    let vault = vault(&state).await?;
    tauri::async_runtime::spawn_blocking(move || {
        vault.change_password(&old_password, &new_password)
    })
    .await
    .map_err(error)?
    .map_err(error)
}
#[cfg(desktop)]
#[tauri::command]
async fn export_backup(app: tauri::AppHandle, state: State<'_, DesktopState>) -> Reply<Option<u8>> {
    let french = locale::french(&node(&state).await?.settings());
    let account = vault(&state).await?;
    let path = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title(locale::text(
                french,
                "Export encrypted backup — choose a new file name",
                "Exporter la sauvegarde chiffrée — choisissez un nouveau nom de fichier",
            ))
            .add_filter(
                locale::text(french, "Ochat backup", "Sauvegarde Ochat"),
                &["ochat-backup"],
            )
            .set_file_name("ochat.ochat-backup")
            .blocking_save_file()
    })
    .await
    .map_err(error)?;
    if let Some(path) = path {
        let path = path.into_path().map_err(error)?;
        if !Arc::ptr_eq(&account, &vault(&state).await?) {
            return Err("Account changed".into());
        }
        let version = tauri::async_runtime::spawn_blocking(move || account.export_versioned(&path))
            .await
            .map_err(error)?
            .map_err(backup_selection::report)?;
        Ok(Some(version))
    } else {
        Ok(None)
    }
}
#[cfg(desktop)]
#[tauri::command]
async fn choose_backup(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
) -> Reply<Option<String>> {
    let revision = backup_selection::begin(&state).await?;
    let french = locale::system_french();
    let path = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title(locale::text(
                french,
                "Select an encrypted Ochat backup",
                "Choisir une sauvegarde Ochat chiffrée",
            ))
            .add_filter(
                locale::text(french, "Ochat backup", "Sauvegarde Ochat"),
                &["ochat-backup"],
            )
            .blocking_pick_file()
    })
    .await
    .map_err(error)?;
    if let Some(path) = path {
        let path = path.into_path().map_err(error)?;
        let path = tauri::async_runtime::spawn_blocking(move || {
            backup_selection::validate(&path).map(|_| path)
        })
        .await
        .map_err(error)??;
        let name = path
            .file_name()
            .ok_or("Invalid backup file")?
            .to_string_lossy()
            .into_owned();
        Ok(backup_selection::finish(&state, revision, path)
            .await
            .then_some(name))
    } else {
        Ok(None)
    }
}
#[tauri::command]
async fn clear_backup_selection(
    _app: tauri::AppHandle,
    state: State<'_, DesktopState>,
) -> Reply<()> {
    #[cfg(target_os = "android")]
    {
        let revision = state.pending_backup.lock().await.cancel();
        mobile_documents::cancel_backup_read(&_app, revision).await;
    }
    #[cfg(not(target_os = "android"))]
    state.pending_backup.lock().await.take();
    Ok(())
}
#[tauri::command]
async fn import_backup(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    recovery_key: String,
    password: String,
    replace: bool,
) -> Reply<()> {
    let _guard = state.account_guard.lock().await;
    if state.session.lock().await.is_some() {
        return Err("Lock your account before importing".into());
    }
    let path = state
        .pending_backup
        .lock()
        .await
        .selected()
        .ok_or("Choose a backup file first")?;
    let dir = directory(&app)?;
    let recovery_key = zeroize::Zeroizing::new(recovery_key);
    let password = zeroize::Zeroizing::new(password);
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(mobile)]
        let selected = path.path();
        #[cfg(desktop)]
        let selected = path.as_path();
        backup_selection::validate(selected)?;
        Vault::import(&dir, selected, &recovery_key, &password, replace)
            .map_err(backup_selection::report)
    })
    .await
    .map_err(error)??;
    state.pending_backup.lock().await.take();
    Ok(())
}
#[tauri::command]
async fn snapshot(state: State<'_, DesktopState>) -> Reply<Snapshot> {
    Ok(node(&state).await?.snapshot())
}
#[tauri::command]
async fn select_room(state: State<'_, DesktopState>, id: Uuid) -> Reply<Option<Snapshot>> {
    node(&state).await?.select_room(id).await.map_err(error)
}
#[tauri::command]
async fn room_snapshots(state: State<'_, DesktopState>) -> Reply<Vec<Snapshot>> {
    Ok(node(&state).await?.snapshots())
}
#[tauri::command]
async fn room_participants(
    state: State<'_, DesktopState>,
    room: Uuid,
) -> Reply<Vec<ochat_core::network_exports::PeerView>> {
    node(&state).await?.participants(room).map_err(error)
}
#[tauri::command]
async fn create_room(state: State<'_, DesktopState>, name: String, direct: bool) -> Reply<String> {
    let hub = node(&state).await?;
    let value = hub
        .create_room(&name, if direct { 2 } else { 0 })
        .await
        .map_err(error)?;
    ochat_core::invitations::Code::from_legacy(&value, Some(&hub.snapshot())).map_err(error)
}
#[tauri::command]
async fn join_room(state: State<'_, DesktopState>, invitation: String) -> Reply<()> {
    node(&state)
        .await?
        .join(&invitation)
        .await
        .map_err(|e| format!("{e:#}"))
}
#[tauri::command]
async fn reopen_room(state: State<'_, DesktopState>, id: Uuid) -> Reply<()> {
    node(&state).await?.reopen_room(id).await.map_err(error)
}
#[tauri::command]
async fn leave_room(
    _app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    room: Uuid,
) -> Reply<()> {
    let account = node(&state).await?;
    let active = account.snapshot();
    account.leave_if_selected(room).await.map_err(error)?;
    // Leaving an unrelated group must not close another room's screen capture.
    if active.room.is_some_and(|r| r.id == room) && (active.voice || active.call.is_some()) {
        state.effects.stop_all();
        #[cfg(desktop)]
        state.effects.toolbar.close(&_app, None);
    }
    Ok(())
}
#[tauri::command]
async fn list_rooms(
    state: State<'_, DesktopState>,
) -> Reply<Vec<ochat_core::network_exports::RoomView>> {
    node(&state).await?.archived_rooms().map_err(error)
}
#[tauri::command]
async fn list_friends(
    state: State<'_, DesktopState>,
) -> Reply<Vec<ochat_core::network_exports::FriendView>> {
    node(&state).await?.friends().map_err(error)
}
#[tauri::command]
async fn add_friend(state: State<'_, DesktopState>, peer: String) -> Reply<bool> {
    node(&state).await?.add_friend(&peer).await.map_err(error)
}
#[tauri::command]
async fn contact_id(state: State<'_, DesktopState>) -> Reply<String> {
    let value = node(&state).await?.contact_id().await.map_err(error)?;
    ochat_core::invitations::Code::from_legacy(&value, None).map_err(error)
}
#[tauri::command]
async fn send_friend_request(
    state: State<'_, DesktopState>,
    identifier: String,
) -> Reply<ochat_core::network_exports::FriendRequestResult> {
    node(&state)
        .await?
        .request_friend(&identifier)
        .await
        .map_err(|e| format!("{e:#}"))
}
#[tauri::command]
async fn retry_friend_request(
    state: State<'_, DesktopState>,
    peer: String,
) -> Reply<ochat_core::network_exports::FriendRequestResult> {
    node(&state)
        .await?
        .retry_friend_request(&peer)
        .await
        .map_err(error)
}
#[tauri::command]
async fn respond_friend(state: State<'_, DesktopState>, peer: String, accept: bool) -> Reply<bool> {
    node(&state)
        .await?
        .respond_friend(&peer, accept)
        .await
        .map_err(error)
}
#[tauri::command]
async fn open_direct(state: State<'_, DesktopState>, peer: String) -> Reply<Uuid> {
    node(&state)
        .await?
        .direct_for_display(&peer)
        .await
        .map_err(error)
}
#[tauri::command]
async fn history(
    state: State<'_, DesktopState>,
    room: Uuid,
    channel: Option<Uuid>,
    page: Option<ochat_core::conversations::HistoryPageRequest>,
) -> Reply<serde_json::Value> {
    let node = node(&state).await?;
    tauri::async_runtime::spawn_blocking(move || {
        match page {
            Some(request) => {
                serde_json::to_value(node.history_page(room, channel, request).map_err(error)?)
            }
            None => serde_json::to_value(node.history_in_channel(room, channel).map_err(error)?),
        }
        .map_err(error)
    })
    .await
    .map_err(error)?
}
#[tauri::command]
async fn history_on_date(
    state: State<'_, DesktopState>,
    room: Uuid,
    channel: Option<Uuid>,
    start: u64,
    end: u64,
) -> Reply<Option<ochat_core::conversations::MessageRef>> {
    let node = node(&state).await?;
    tauri::async_runtime::spawn_blocking(move || {
        node.history_on_date(room, channel, start, end)
            .map_err(error)
    })
    .await
    .map_err(error)?
}
#[tauri::command]
async fn message_updates(
    state: State<'_, DesktopState>,
    room: Uuid,
) -> Reply<Vec<ochat_core::message_tools::Update>> {
    node(&state).await?.message_updates(room).map_err(error)
}
#[tauri::command]
async fn update_message(
    state: State<'_, DesktopState>,
    room: Uuid,
    message: ochat_core::conversations::MessageRef,
    change: ochat_core::message_tools::Change,
) -> Reply<()> {
    node(&state)
        .await?
        .update_message(room, message, change)
        .await
        .map_err(error)
}
#[tauri::command]
async fn message_deliveries(
    state: State<'_, DesktopState>,
    room: Uuid,
    ids: Option<Vec<Uuid>>,
) -> Reply<Vec<serde_json::Value>> {
    let node = node(&state).await?;
    match ids {
        Some(ids) => node.deliveries_for(room, &ids),
        None => node.deliveries(room),
    }
    .map_err(error)
}
#[tauri::command]
async fn retry_message(state: State<'_, DesktopState>, room: Uuid, id: Uuid) -> Reply<usize> {
    node(&state)
        .await?
        .retry_message(room, id)
        .await
        .map_err(error)
}
#[tauri::command]
async fn peer_verification(
    state: State<'_, DesktopState>,
    peer: String,
) -> Reply<serde_json::Value> {
    node(&state).await?.verification(&peer).map_err(error)
}
#[tauri::command]
async fn verify_identity(
    state: State<'_, DesktopState>,
    peer: String,
    fingerprint: String,
    verified: bool,
) -> Reply<()> {
    node(&state)
        .await?
        .verify_identity(&peer, &fingerprint, verified)
        .map_err(error)
}
#[tauri::command]
async fn shared_items(
    state: State<'_, DesktopState>,
    room: Uuid,
) -> Reply<Vec<ochat_core::network_exports::HistoryEntry>> {
    node(&state).await?.shared_items(room).map_err(error)
}
#[tauri::command]
async fn review_activity(state: State<'_, DesktopState>) -> Reply<()> {
    node(&state).await?.review_activity().map_err(error)
}
#[tauri::command]
async fn activity_items(
    state: State<'_, DesktopState>,
) -> Reply<Vec<ochat_core::network_exports::HistoryEntry>> {
    node(&state).await?.activity_items().map_err(error)
}
#[tauri::command]
async fn voice_diagnostics(state: State<'_, DesktopState>) -> Reply<serde_json::Value> {
    Ok(node(&state).await?.voice_diagnostics())
}
#[tauri::command]
async fn search_history(
    state: State<'_, DesktopState>,
    query: String,
    room: Option<Uuid>,
    channel: Option<Uuid>,
    offset: Option<usize>,
) -> Reply<ochat_core::conversations::SearchPage> {
    let node = node(&state).await?;
    tauri::async_runtime::spawn_blocking(move || {
        node.search_history_in_channel(&query, room, channel, offset.unwrap_or(0))
    })
    .await
    .map_err(error)?
    .map_err(error)
}
#[tauri::command]
async fn message_by_id(
    state: State<'_, DesktopState>,
    room: Uuid,
    reference: ochat_core::conversations::MessageRef,
) -> Reply<Option<ochat_core::network_exports::HistoryEntry>> {
    node(&state)
        .await?
        .timeline_item(room, &reference)
        .map_err(error)
}
#[tauri::command]
async fn hold_to_talk(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    room: Uuid,
    pressed: bool,
    sequence: u64,
) -> Reply<()> {
    let node = node(&state).await?;
    #[cfg(target_os = "android")]
    let focused = pressed && android_audio::focused(&app).await;
    #[cfg(target_os = "ios")]
    let focused = pressed && ios_privacy::active(&app).await;
    #[cfg(desktop)]
    let focused = app
        .get_webview_window("main")
        .is_some_and(|w| w.is_focused().unwrap_or(false));
    node.hold_to_talk(room, pressed && focused, sequence);
    Ok(())
}
#[tauri::command]
async fn delete_history(state: State<'_, DesktopState>, room: Uuid) -> Reply<()> {
    node(&state).await?.delete_history(room).map_err(error)
}
#[tauri::command]
async fn read_marker(
    state: State<'_, DesktopState>,
    room: Uuid,
    channel: Option<Uuid>,
) -> Reply<ochat_core::conversations::ReadMarker> {
    node(&state)
        .await?
        .read_marker_in_channel(room, channel)
        .map_err(error)
}
#[tauri::command]
async fn mark_read(
    state: State<'_, DesktopState>,
    room: Uuid,
    channel: Option<Uuid>,
    through: u64,
    ids: Vec<Uuid>,
) -> Reply<ochat_core::conversations::ReadMarker> {
    node(&state)
        .await?
        .mark_read_in_channel(room, channel, through, ids)
        .map_err(error)
}
#[tauri::command]
async fn unread_counts(
    state: State<'_, DesktopState>,
) -> Reply<std::collections::HashMap<Uuid, usize>> {
    node(&state).await?.unread_counts().map_err(error)
}
#[tauri::command]
fn chat_view(
    state: State<'_, DesktopState>,
    room: Option<Uuid>,
    channel: Option<Uuid>,
    reading: bool,
) {
    *state.effects.view.lock().unwrap() = (room, channel, reading);
}
#[tauri::command]
async fn preview_call_sound(
    _app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    cue: audio::CallCue,
    volume: f32,
) -> Reply<()> {
    let node = node(&state).await?;
    if !(0.0..=1.0).contains(&volume) {
        return Err("Invalid preview volume".into());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    if let Some(old) = state
        .effects
        .cue_preview
        .lock()
        .unwrap()
        .replace(cancel.clone())
    {
        old.store(true, Ordering::Release);
    }
    // Use the live mixer in voice. Outside voice, open only the output device.
    // Explicit previews bypass the saved switches, never the listening volume.
    if volume == 0.0 || node.preview_call_sound(cue, volume) {
        return Ok(());
    }
    let device = node.settings().audio;
    let gain = device.output_volume * volume;
    if gain == 0.0 {
        return Ok(());
    }
    #[cfg(target_os = "ios")]
    return ios_ring::preview(&_app, cue, gain, cancel);
    #[cfg(not(target_os = "ios"))]
    tauri::async_runtime::spawn_blocking(move || {
        audio::play_output(cue.samples(), device, gain, cancel, false)
    })
    .await
    .map_err(error)?
    .map_err(error)
}
#[cfg(desktop)]
#[tauri::command]
async fn test_notification(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
) -> Reply<&'static str> {
    use tauri_plugin_notification::PermissionState;
    let settings = node(&state).await?.settings();
    // Desktop backends may grant the request without reporting the OS delivery state.
    match app.notification().request_permission() {
        Ok(PermissionState::Denied) => return Ok("denied"),
        Ok(PermissionState::Granted) => {}
        Ok(_) => return Ok("unknown"),
        Err(_) => return Ok("failed"),
    }
    let body = if locale::french(&settings) {
        "Ceci est une notification de test."
    } else {
        "This is a test notification."
    };
    Ok(
        if app
            .notification()
            .builder()
            .title("Ochat")
            .body(body)
            .show()
            .is_ok()
        {
            "requested"
        } else {
            "failed"
        },
    )
}
#[tauri::command]
async fn delete_room(state: State<'_, DesktopState>, room: Uuid) -> Reply<()> {
    node(&state).await?.delete_room(room).await.map_err(error)
}
#[tauri::command]
async fn forget_room(state: State<'_, DesktopState>, room: Uuid) -> Reply<()> {
    node(&state).await?.forget_room(room).await.map_err(error)
}
#[tauri::command]
async fn send_text(
    state: State<'_, DesktopState>,
    room: Option<Uuid>,
    channel: Option<Uuid>,
    text: String,
    mentions: Option<Vec<ochat_core::conversations::Mention>>,
    reply_to: Option<ochat_core::conversations::MessageRef>,
    emojis: Option<Vec<ochat_core::emoji::EmojiRef>>,
) -> Reply<usize> {
    node(&state)
        .await?
        .send_reply_in_channel(
            room,
            channel,
            &text,
            mentions.unwrap_or_default(),
            reply_to,
            emojis.unwrap_or_default(),
        )
        .await
        .map_err(error)
}
#[tauri::command]
async fn set_typing(
    state: State<'_, DesktopState>,
    active: bool,
    room: Option<Uuid>,
    channel: Option<Uuid>,
) -> Reply<()> {
    node(&state)
        .await?
        .set_typing_in_channel(room, channel, active)
        .await
        .map_err(error)
}
#[tauri::command]
async fn get_invitation(state: State<'_, DesktopState>) -> Reply<String> {
    let hub = node(&state).await?;
    let snapshot = hub.snapshot();
    let value = hub.invitation().await.map_err(error)?;
    ochat_core::invitations::Code::from_legacy(&value, Some(&snapshot)).map_err(error)
}
#[tauri::command]
async fn inspect_invitation(
    state: State<'_, DesktopState>,
    code: String,
) -> Reply<ochat_core::invitations::Preview> {
    node(&state).await?;
    ochat_core::invitations::Code::parse(&code)
        .map(|code| code.preview)
        .map_err(|_| "Invalid or unsupported invitation".to_owned())
}
#[tauri::command]
async fn copy_legacy_invitation(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    code: String,
) -> Reply<()> {
    let value = ochat_core::invitations::Code::parse(&code)
        .map_err(|_| "Invalid or unsupported invitation".to_owned())?;
    node(&state).await?;
    app.clipboard().write_text(&value.legacy).map_err(error)
}
#[tauri::command]
fn copy_text(app: tauri::AppHandle, text: String) -> Reply<()> {
    #[cfg(target_os = "ios")]
    if text.contains("ochat-recovery1:") {
        return ios_privacy::copy_secret(&app, text);
    }
    app.clipboard().write_text(&text).map_err(error)?;
    if text.starts_with("ochat-recovery1:") {
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(60)).await;
            if app.clipboard().read_text().ok().as_deref() == Some(&text) {
                let _ = app.clipboard().write_text("");
            }
        });
    }
    Ok(())
}
#[cfg(desktop)]
#[tauri::command]
async fn send_file(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    reply_to: Option<ochat_core::conversations::MessageRef>,
    locale: Option<String>,
) -> Reply<bool> {
    let sender = node(&state).await?;
    let snapshot = sender.snapshot();
    let conversation = snapshot
        .room
        .ok_or_else(|| "Choose a conversation first".to_string())?;
    let room = conversation.id;
    let channel = snapshot.text_channel;
    let destination = match snapshot.channels.iter().find(|c| Some(c.id) == channel) {
        Some(c) => format!("{} / #{}", conversation.name, c.name),
        None => conversation.name,
    };
    let french = locale.as_deref().map_or_else(
        || locale::french(&sender.settings()),
        |lang| lang.starts_with("fr"),
    );
    let path = tauri::async_runtime::spawn_blocking(move || -> Reply<Option<PathBuf>> {
        let title = if french {
            "Envoyer un fichier"
        } else {
            "Send a file"
        };
        let Some(file) = app.dialog().file().set_title(title).blocking_pick_file() else {
            return Ok(None);
        };
        let path = file.into_path().map_err(error)?;
        let bytes = path.metadata().map_err(error)?.len();
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        let (question, send, cancel) = if french {
            (
                format!("Envoyer à {destination} ?\n\n{name}\n{bytes} octets"),
                "Envoyer",
                "Annuler",
            )
        } else {
            (
                format!("Send to {destination}?\n\n{name}\n{bytes} bytes"),
                "Send",
                "Cancel",
            )
        };
        let accepted = app
            .dialog()
            .message(question)
            .title(title)
            .buttons(tauri_plugin_dialog::MessageDialogButtons::OkCancelCustom(
                send.into(),
                cancel.into(),
            ))
            .blocking_show();
        Ok(accepted.then_some(path))
    })
    .await
    .map_err(error)??;
    if let Some(path) = path {
        let current = node(&state).await?;
        let view = current.snapshot();
        if Arc::ptr_eq(&sender, &current)
            && view.room.is_some_and(|r| r.id == room)
            && view.text_channel == channel
        {
            return send_chat_path(&sender, room, channel, path, reply_to).await;
        }
    }
    Ok(false)
}
#[cfg(desktop)]
#[tauri::command]
async fn receive_file(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    room: Uuid,
    peer: String,
    id: Uuid,
) -> Reply<bool> {
    let node = node(&state).await?.room_node(room).map_err(error)?;
    let offer = node.incoming_offer(&peer, id).map_err(error)?;
    let transfer_vault = vault(&state).await?;
    let name = offer.name.clone();
    let french = locale::french(&node.settings());
    let path = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title(locale::text(
                french,
                "Save received file — choose a new file name",
                "Enregistrer le fichier reçu — choisissez un nouveau nom de fichier",
            ))
            .set_file_name(&name)
            .blocking_save_file()
    })
    .await
    .map_err(error)?;
    if let Some(path) = path {
        if !Arc::ptr_eq(&transfer_vault, &vault(&state).await?)
            || node.snapshot().room.is_none_or(|r| r.id != room)
            || node.incoming_offer(&peer, id).map_err(error)? != offer
        {
            return Err("The original offer is no longer available".into());
        }
        node.receive_file(&peer, id, path.clone().into_path().map_err(error)?)
            .await
            .map_err(|e| format!("{e:#}"))?;
        transfer_vault
            .put(
                &format!("desktop_download/{room}/{id}/{peer}"),
                &path.into_path().map_err(error)?,
            )
            .map_err(error)?;
        Ok(true)
    } else {
        Ok(false)
    }
}
#[tauri::command]
async fn reject_file(
    state: State<'_, DesktopState>,
    room: Uuid,
    peer: String,
    id: Uuid,
) -> Reply<()> {
    node(&state)
        .await?
        .room_node(room)
        .map_err(error)?
        .reject_file(&peer, id)
        .map_err(error)
}
#[tauri::command]
async fn get_settings(state: State<'_, DesktopState>) -> Reply<Settings> {
    Ok(node(&state).await?.settings())
}
#[cfg(desktop)]
#[tauri::command]
async fn set_room_illustration(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    room: Uuid,
    remove: bool,
) -> Reply<bool> {
    let node = node(&state).await?;
    let french = locale::french(&node.settings());
    let bytes = if remove {
        None
    } else {
        let path = tauri::async_runtime::spawn_blocking(move || {
            app.dialog()
                .file()
                .set_title(locale::text(
                    french,
                    "Choose room illustration",
                    "Choisir l’image du groupe",
                ))
                .add_filter("Image", &["png", "jpg", "jpeg", "webp", "gif"])
                .blocking_pick_file()
        })
        .await
        .map_err(error)?;
        let Some(path) = path else {
            return Ok(false);
        };
        let path = path.into_path().map_err(error)?;
        let bytes = tauri::async_runtime::spawn_blocking(move || {
            use std::io::Read;
            let mut bytes = Vec::new();
            std::fs::File::open(path)?
                .take(10 * 1024 * 1024 + 1)
                .read_to_end(&mut bytes)?;
            Ok::<_, std::io::Error>(bytes)
        })
        .await
        .map_err(error)?
        .map_err(error)?;
        Some(bytes)
    };
    node.set_room_illustration(room, bytes)
        .await
        .map_err(|e| format!("{e:#}"))?;
    Ok(true)
}
#[tauri::command]
async fn link_preview(
    state: State<'_, DesktopState>,
    url: String,
    user_activated: Option<bool>,
) -> Reply<ochat_core::links::LinkPreview> {
    let account = node(&state).await?;
    if user_activated != Some(true) && !account.settings().automatic_link_previews() {
        return Err(
            "Automatic link previews are disabled. Click Load preview to contact this website."
                .into(),
        );
    }
    let epoch = state.effects.preview_epoch.load(Ordering::SeqCst);
    let cancelled = async {
        loop {
            tokio::time::sleep(Duration::from_millis(100)).await;
            if state.effects.preview_epoch.load(Ordering::SeqCst) != epoch {
                break;
            }
        }
    };
    tokio::select! {
        result=ochat_core::privacy::guard(ochat_core::links::fetch(&url))=>result.map_err(|_|"Preview unavailable. You can still open the link in your browser.".into()),
        _=cancelled=>Err("Preview cancelled".into()),
    }
}
#[tauri::command]
async fn open_link(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    url: String,
    tor_browser_confirmed: Option<bool>,
) -> Reply<()> {
    use tauri_plugin_opener::OpenerExt;
    let account = node(&state).await?;
    ochat_core::links::http_url(&url).map_err(error)?;
    if account.settings().tor_enabled && tor_browser_confirmed != Some(true) {
        return Err("Your external browser is not protected by Ochat's Tor connection. Confirm opening or copy the link to Tor Browser".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(error)
}
#[tauri::command]
async fn get_conversation_layout(
    state: State<'_, DesktopState>,
) -> Reply<ochat_core::settings::ConversationLayout> {
    node(&state).await?.conversation_layout().map_err(error)
}
#[tauri::command]
async fn save_conversation_layout(
    state: State<'_, DesktopState>,
    layout: ochat_core::settings::ConversationLayout,
) -> Reply<ochat_core::settings::ConversationLayout> {
    node(&state)
        .await?
        .save_conversation_layout(layout)
        .map_err(error)
}
#[tauri::command]
async fn save_settings(
    _app: tauri::AppHandle,
    webview: tauri::Webview,
    state: State<'_, DesktopState>,
    settings: Settings,
    webhook: Option<ochat_core::discord_webhook::Draft>,
) -> Reply<bool> {
    let _guard = state.account_guard.lock().await;
    #[cfg(desktop)]
    let app = _app;
    settings.validate().map_err(error)?;
    let account = node(&state).await?;
    let old = account.settings();
    #[cfg(target_os = "ios")]
    if settings.tor_enabled && !old.tor_enabled {
        let saved = vault(&state).await?;
        ochat_core::privacy::check_tor_storage(saved.directory())
            .await
            .map_err(|_| locale::text(
                locale::french(&settings),
                "Tor could not start on this iPhone. Your connection settings have not changed.",
                "Impossible de démarrer Tor sur cet iPhone. Les réglages de connexion restent inchangés.",
            ))?;
    }
    let pending = if let Some(draft) = webhook {
        discord_commands::require_main(&webview)?;
        let saved = vault(&state).await?;
        let change = draft.prepare(&saved).map_err(error)?;
        Some((saved, change))
    } else {
        None
    };
    if old.tor_enabled != settings.tor_enabled || old.relay_only != settings.relay_only {
        if let Some((saved, change)) = pending {
            change.commit(&saved, &settings).map_err(error)?;
        } else {
            vault(&state)
                .await?
                .put("profile/settings", &settings)
                .map_err(error)?;
        }
        state.effects.stop_all();
        #[cfg(desktop)]
        desktop::close_controls(&app, &state);
        #[cfg(desktop)]
        let _ = app.notification().remove_all_active();
        #[cfg(target_os = "android")]
        android_notifications::end(&_app).await;
        #[cfg(target_os = "ios")]
        ios_notifications::clear(true);
        if let Some(session) = state.session.lock().await.take() {
            session.bridge.abort();
            session.node.close().await;
        }
        #[cfg(desktop)]
        desktop::sync_language(&app, locale::system_french());
        return Ok(true);
    }
    #[cfg(desktop)]
    {
        shortcuts::install(&app, &settings)?;
        state.effects.stop_test();
        state.effects.stop_ring();
    }
    state.effects.preview_epoch.fetch_add(1, Ordering::SeqCst);
    #[cfg(desktop)]
    if let Err(e) = native_theme(&app, &settings.theme) {
        let _ = shortcuts::install(&app, &old);
        return Err(e);
    }
    let result = if let Some((saved, change)) = pending {
        account
            .update_settings_with_webhook(settings, &saved, change)
            .await
    } else {
        account.update_settings(settings).await
    };
    if let Err(e) = result {
        #[cfg(desktop)]
        {
            let _ = shortcuts::install(&app, &old);
            let _ = native_theme(&app, &old.theme);
        }
        return Err(format!("{e:#}"));
    }
    #[cfg(desktop)]
    desktop::sync_language(&app, locale::french(&account.settings()));
    #[cfg(target_os = "android")]
    android_notifications::dismiss(&_app).await;
    #[cfg(target_os = "ios")]
    ios_notifications::clear(false);
    Ok(false)
}
#[cfg(desktop)]
fn native_theme(app: &tauri::AppHandle, theme: &str) -> Reply<()> {
    if let Some(window) = app.get_webview_window("main") {
        window
            .set_theme(match theme {
                "dark" => Some(tauri::Theme::Dark),
                "light" => Some(tauri::Theme::Light),
                _ => None,
            })
            .map_err(error)?;
    }
    Ok(())
}
#[cfg(desktop)]
#[tauri::command]
async fn audio_devices() -> Reply<Vec<audio::AudioDeviceInfo>> {
    tauri::async_runtime::spawn_blocking(audio::devices)
        .await
        .map_err(error)?
        .map_err(error)
}
#[derive(Serialize)]
struct AudioStatus {
    phase: u8,
    speaking: bool,
    level: f32,
    testing: bool,
}
#[tauri::command]
async fn audio_status(state: State<'_, DesktopState>) -> Reply<AudioStatus> {
    let node = node(&state).await?;
    let test = state.effects.test.lock().unwrap();
    if let Some(test) = test.as_ref().filter(|t| t.running.load(Ordering::Acquire)) {
        Ok(AudioStatus {
            phase: test.phase.load(Ordering::Acquire),
            speaking: test.speaking.load(Ordering::Acquire),
            level: f32::from_bits(test.level.load(Ordering::Relaxed)),
            testing: true,
        })
    } else {
        Ok(AudioStatus {
            phase: 0,
            speaking: node.snapshots().iter().any(|s| s.speaking),
            level: node.audio_level(),
            testing: false,
        })
    }
}
#[tauri::command]
async fn test_microphone(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    settings: Settings,
) -> Reply<()> {
    settings.validate().map_err(error)?;
    #[cfg(target_os = "android")]
    let _guard = android_audio::authorize(&app, &state).await?;
    #[cfg(target_os = "ios")]
    let _guard = ios_audio::authorize(&app, &state).await?;
    #[cfg(mobile)]
    if state.effects.recording.lock().unwrap().is_some() {
        return Err("Finish your voice message before testing the microphone".into());
    }
    let node = node(&state).await?;
    if node.media_busy() {
        return Err("End the call before testing your microphone".into());
    }
    state.effects.stop_test();
    let cancel = Arc::new(AtomicBool::new(false));
    let level = Arc::new(AtomicU32::new(0));
    let running = Arc::new(AtomicBool::new(true));
    let phase = Arc::new(AtomicU8::new(1));
    let speaking = Arc::new(AtomicBool::new(false));
    *state.effects.test.lock().unwrap() = Some(TestRun {
        phase: phase.clone(),
        speaking: speaking.clone(),
        cancel: cancel.clone(),
        level: level.clone(),
        running: running.clone(),
    });
    tauri::async_runtime::spawn(async move {
        let result =
            audio::microphone_test(settings.audio, cancel.clone(), level, phase, speaking).await;
        running.store(false, Ordering::Release);
        if let Err(e) = result {
            if !cancel.load(Ordering::Acquire) {
                let _=app.emit_to("main","ochat",serde_json::json!({"type":"notice","text":format!("Microphone test failed: {e:#}")}));
            }
        }
    });
    Ok(())
}
#[tauri::command]
fn stop_microphone_test(state: State<'_, DesktopState>) {
    state.effects.stop_test();
}
#[tauri::command]
async fn start_voice(_app: tauri::AppHandle, state: State<'_, DesktopState>) -> Reply<()> {
    #[cfg(target_os = "android")]
    let _guard = android_audio::authorize(&_app, &state).await?;
    #[cfg(target_os = "ios")]
    let _guard = ios_audio::authorize(&_app, &state).await?;
    state.effects.stop_test();
    node(&state)
        .await?
        .start_voice()
        .await
        .map_err(|e| format!("{e:#}"))
}
#[tauri::command]
async fn stop_voice(state: State<'_, DesktopState>, room: Option<Uuid>) -> Reply<()> {
    node(&state).await?.stop_voice_in(room).await.map_err(error)
}
#[tauri::command]
async fn set_muted(state: State<'_, DesktopState>, muted: bool, room: Option<Uuid>) -> Reply<()> {
    node(&state).await?.set_muted_in(room, muted).map_err(error)
}
#[tauri::command]
async fn call_peer(
    _app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    room: Option<Uuid>,
    muted: Option<bool>,
) -> Reply<()> {
    #[cfg(target_os = "android")]
    let _guard = android_audio::authorize(&_app, &state).await?;
    #[cfg(target_os = "ios")]
    let _guard = ios_audio::authorize(&_app, &state).await?;
    state.effects.stop_test();
    node(&state)
        .await?
        .call_with_mic(room, muted)
        .await
        .map_err(error)
}
#[tauri::command]
async fn accept_call(
    _app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    id: Uuid,
    muted: Option<bool>,
) -> Reply<()> {
    #[cfg(target_os = "android")]
    let _guard = android_audio::authorize(&_app, &state).await?;
    #[cfg(target_os = "ios")]
    let _guard = {
        // A cancelled or superseded call must not trigger a system prompt.
        let snapshot = node(&state).await?.snapshot();
        if !snapshot
            .call
            .is_some_and(|c| c.id == id && c.status == "incoming")
        {
            return Err("This call is no longer available".into());
        }
        ios_ring::silence(&_app, id).await?;
        ios_audio::authorize(&_app, &state).await?
    };
    state.effects.stop_test();
    #[cfg(desktop)]
    state.effects.stop_ring();
    node(&state)
        .await?
        .accept_with_mic(id, muted)
        .await
        .map_err(|e| format!("{e:#}"))
}
#[tauri::command]
async fn end_call(state: State<'_, DesktopState>, room: Option<Uuid>) -> Reply<()> {
    #[cfg(desktop)]
    state.effects.stop_ring();
    node(&state).await?.end_call_in(room).await.map_err(error)
}
#[tauri::command]
async fn room_emojis(state: State<'_, DesktopState>, room: Uuid) -> Reply<Vec<EmojiEdit>> {
    Ok(node(&state).await?.room_emojis(room))
}
#[tauri::command]
async fn emoji_asset(state: State<'_, DesktopState>, hash: String) -> Reply<Option<String>> {
    Ok(node(&state)
        .await?
        .emoji_asset(&hash)
        .map_err(error)?
        .map(|a| a.data_url()))
}
#[cfg(desktop)]
#[tauri::command]
async fn import_emoji(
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
                "Add an image to this room’s shared emoji library",
                "Ajouter une image aux émojis partagés du groupe",
            ))
            .add_filter(
                locale::text(french, "Static image", "Image fixe"),
                &["png", "jpg", "jpeg", "webp"],
            )
            .blocking_pick_file()
    })
    .await
    .map_err(error)?;
    if let Some(path) = path {
        let path = path.into_path().map_err(error)?;
        if tokio::fs::metadata(&path).await.map_err(error)?.len() > 10 * 1024 * 1024 {
            return Err("Choose an image smaller than 10 MiB".into());
        }
        let bytes = tokio::fs::read(path).await.map_err(error)?;
        node.edit_emoji(None, &name, Some(bytes), false)
            .await
            .map_err(|e| format!("{e:#}"))?;
        Ok(true)
    } else {
        Ok(false)
    }
}
#[tauri::command]
async fn edit_emoji(
    state: State<'_, DesktopState>,
    id: Uuid,
    name: String,
    removed: bool,
) -> Reply<()> {
    node(&state)
        .await?
        .edit_emoji(Some(id), &name, None, removed)
        .await
        .map_err(error)
}

#[cfg(desktop)]
#[tauri::command]
async fn choose_profile_photo(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
) -> Reply<bool> {
    let node = node(&state).await?;
    let french = locale::french(&node.settings());
    let path = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title(locale::text(
                french,
                "Choose your profile photo",
                "Choisir votre photo de profil",
            ))
            .add_filter(
                locale::text(french, "Profile image", "Photo de profil"),
                &["png", "jpg", "jpeg", "webp", "gif"],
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
    node.set_profile_photo(Some(bytes)).await.map_err(error)?;
    Ok(true)
}
#[tauri::command]
async fn remove_profile_photo(state: State<'_, DesktopState>) -> Reply<()> {
    node(&state)
        .await?
        .set_profile_photo(None)
        .await
        .map_err(error)
}

// Compile the phone command table in host tests as well.
#[cfg(any(target_os = "ios", test))]
mod ios_commands;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    capture_permissions::configure_dev_origin(context.config().build.dev_url.as_ref());
    let builder = tauri::Builder::default();
    #[cfg(all(target_os = "ios", target_abi = "sim"))]
    let builder = ios_smoke::configure(builder);
    #[cfg(target_os = "ios")]
    let builder = builder
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("ochat-ios")
                .js_init_script("Object.defineProperty(window, '__OCHAT_IOS__', {value:true});")
                .build(),
        )
        .setup(ios_privacy::setup)
        .on_permission_request(|_, _| tauri::webview::PermissionResponse::Deny);
    #[cfg(target_os = "android")]
    let builder = builder.plugin(mobile_documents::plugin());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(android_audio::plugin());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(
        tauri::plugin::Builder::<tauri::Wry>::new("ochat-notifications")
            .setup(|app, api| {
                let handle =
                    api.register_android_plugin("app.ochat.mobile", "OchatNotificationsPlugin")?;
                app.manage(android_notifications::Notifications(handle));
                Ok(())
            })
            .build(),
    );
    #[cfg(target_os = "android")]
    let builder = builder.plugin(
        tauri::plugin::Builder::<tauri::Wry>::new("ochat-network")
            .setup(|app, api| {
                let handle =
                    api.register_android_plugin("app.ochat.mobile", "OchatNetworkPlugin")?;
                app.manage(AndroidNetwork(handle));
                Ok(())
            })
            .build(),
    );
    #[cfg(target_os = "android")]
    let builder = builder.plugin(
        tauri::plugin::Builder::<tauri::Wry>::new("ochat-projection")
            .setup(|app, api| {
                let plugin =
                    api.register_android_plugin("app.ochat.mobile", "OchatProjectionPlugin")?;
                app.manage(android_projection::Projection(plugin));
                Ok(())
            })
            .build(),
    );
    #[cfg(not(target_os = "ios"))]
    let builder = builder.on_permission_request(|webview, kind| {
        use tauri::webview::{PermissionKind, PermissionResponse};
        let source = match kind {
            PermissionKind::Camera => "camera",
            PermissionKind::DisplayCapture => "screen",
            PermissionKind::Microphone => return PermissionResponse::Deny,
            _ => return PermissionResponse::Default,
        };
        if webview.label() != "main" {
            return PermissionResponse::Deny;
        }
        // Android invokes this callback on its UI thread. Asking Wry for
        // webview.url() here queues work on that very same thread. The origin
        // is checked on navigation and on prepare_capture before a grant exists.
        #[cfg(desktop)]
        if !webview
            .url()
            .is_ok_and(|url| capture_permissions::trusted_url(&url))
        {
            return PermissionResponse::Deny;
        }
        #[cfg(target_os = "android")]
        if source != "camera" {
            return PermissionResponse::Deny;
        }
        let state = webview.state::<DesktopState>();
        let allowed = state
            .effects
            .capture_permissions
            .consume(source, |room, media, lease| {
                state.session.try_lock().ok().is_some_and(|session| {
                    session.as_ref().is_some_and(|s| {
                        s.node.snapshots().iter().any(|snapshot| {
                            snapshot.voice
                                && snapshot.room.as_ref().is_some_and(|r| r.id == room)
                                && snapshot
                                    .call
                                    .as_ref()
                                    .map(|call| call.id)
                                    .or(snapshot.voice_channel)
                                    .unwrap_or(room)
                                    == media
                                && snapshot
                                    .call
                                    .as_ref()
                                    .map(|call| call.id)
                                    .or(snapshot.voice_session)
                                    .unwrap_or(media)
                                    == lease
                        })
                    })
                })
            });
        if allowed {
            PermissionResponse::Allow
        } else {
            PermissionResponse::Deny
        }
    });
    #[cfg(desktop)]
    let builder = builder
        .plugin(shortcuts::plugin())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .setup(desktop::setup);
    let app = builder
        // All external links use open_link, including its active-Tor confirmation.
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("trusted-navigation")
                .on_navigation(|webview, url| {
                    #[cfg(mobile)]
                    return command_access::allowed(webview.label(), url, "navigation");
                    #[cfg(desktop)]
                    {
                        let _ = webview;
                        capture_permissions::trusted_url(url)
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(DesktopState::default())
        .invoke_handler(|invoke| {
            let webview = invoke.message.webview_ref();
            if !webview.url().is_ok_and(|url| {
                command_access::allowed(webview.label(), &url, invoke.message.command())
            }) {
                invoke
                    .resolver
                    .reject("This command is unavailable in this window");
                return true;
            }
            #[cfg(target_os = "ios")]
            let handler = ios_commands::handle;
            #[cfg(not(target_os = "ios"))]
            let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
                start_voice_message,
                #[cfg(target_os = "android")]
                mobile_audio::set_audio_route,
                voice_message_status,
                finish_voice_message,
                cancel_voice_message,
                send_voice_message,
                discord_webhook_status,
                save_discord_webhook,
                notify_discord_online,
                #[cfg(desktop)]
                check_for_updates,
                app_version,
                #[cfg(target_os = "android")]
                local_network_access,
                save_workspace,
                spellcheck::spellcheck,
                transfer_history,
                chat_media_info,
                chat_media_chunk,
                receive_chat_media,
                #[cfg(desktop)]
                save_chat_media,
                #[cfg(target_os = "android")]
                chat_media_commands::save_chat_media,
                #[cfg(desktop)]
                reveal_download,
                privacy_dashboard,
                block_peer,
                cancel_pending_message,
                room_management,
                save_room_roles,
                create_controlled_invitation,
                revoke_invitation,
                resume_transfer,
                cancel_transfer,
                thread_history,
                #[cfg(desktop)]
                echo_check,
                set_availability,
                media_library,
                storage_space,
                storage_status,
                set_storage_quota,
                network_privacy_status,
                save_media_library,
                #[cfg(desktop)]
                share_toolbar::screen_audience,
                #[cfg(desktop)]
                share_toolbar::end_share_toolbar,
                #[cfg(desktop)]
                share_toolbar::share_toolbar_status,
                #[cfg(desktop)]
                share_toolbar::share_toolbar_action,
                record_recent_emoji,
                favorite_unicode_emoji,
                favorite_risibank,
                favorite_chat_image,
                saved_image,
                send_saved_image,
                send_risibank_image,
                send_clipboard_image,
                read_clipboard_image,
                message_image,
                begin_message_images,
                save_profile_bio,
                screen_capture_capabilities,
                #[cfg(desktop)]
                list_screen_sources,
                #[cfg(desktop)]
                open_screen_source,
                #[cfg(desktop)]
                read_screen_source,
                confirm_linux_screen,
                start_linux_screen,
                stop_linux_screen,
                acknowledge_screen_preview,
                risibank_browse,
                risibank_image,
                list_channels,
                channel_view,
                join_voice_channel,
                select_text_channel,
                create_channel,
                edit_channel,
                prepare_capture,
                release_capture_permission,
                save_video_preferences,
                system_audio_capabilities,
                send_visual_packet,
                #[cfg(desktop)]
                start_system_audio,
                #[cfg(desktop)]
                stop_system_audio,
                #[cfg(desktop)]
                viewer::open_visual_viewer,
                #[cfg(desktop)]
                viewer::visual_viewer_status,
                personal_emojis,
                import_personal_emoji,
                edit_personal_emoji,
                #[cfg(desktop)]
                send_dropped_files,
                watch_visual,
                request_visual_keyframe,
                start_visual,
                stop_visual,
                send_visual_frame,
                set_deafened,
                set_peer_volume,
                #[cfg(desktop)]
                pause_shortcuts,
                account_status,
                #[cfg(target_os = "android")]
                mobile_resume::resume_mobile_session,
                recover_local_password,
                prepare_account_reset,
                reset_local_account,
                create_account,
                unlock_account,
                lock_account,
                reveal_key,
                change_password,
                #[cfg(desktop)]
                export_backup,
                #[cfg(desktop)]
                choose_backup,
                #[cfg(target_os = "android")]
                mobile_documents::export_backup,
                #[cfg(target_os = "android")]
                mobile_documents::choose_backup,
                clear_backup_selection,
                import_backup,
                snapshot,
                select_room,
                room_snapshots,
                room_participants,
                create_room,
                join_room,
                reopen_room,
                leave_room,
                list_rooms,
                list_friends,
                add_friend,
                contact_id,
                send_friend_request,
                retry_friend_request,
                respond_friend,
                open_direct,
                history,
                history_on_date,
                message_updates,
                update_message,
                message_deliveries,
                retry_message,
                peer_verification,
                verify_identity,
                shared_items,
                activity_items,
                review_activity,
                voice_diagnostics,
                search_history,
                message_by_id,
                hold_to_talk,
                delete_history,
                read_marker,
                mark_read,
                unread_counts,
                #[cfg(desktop)]
                taskbar::set_taskbar_unread,
                chat_view,
                #[cfg(desktop)]
                test_notification,
                #[cfg(target_os = "android")]
                android_notifications::test_notification,
                #[cfg(target_os = "android")]
                android_notifications::android_notification_status,
                #[cfg(target_os = "android")]
                android_notifications::android_connection_service,
                preview_call_sound,
                delete_room,
                forget_room,
                send_text,
                set_typing,
                get_invitation,
                inspect_invitation,
                copy_legacy_invitation,
                copy_text,
                #[cfg(desktop)]
                send_file,
                #[cfg(desktop)]
                receive_file,
                #[cfg(target_os = "android")]
                mobile_documents::send_file,
                #[cfg(target_os = "android")]
                mobile_documents::receive_file,
                reject_file,
                get_settings,
                set_room_illustration,
                link_preview,
                open_link,
                get_conversation_layout,
                save_conversation_layout,
                save_settings,
                #[cfg(desktop)]
                audio_devices,
                audio_status,
                test_microphone,
                stop_microphone_test,
                start_voice,
                stop_voice,
                set_muted,
                call_peer,
                accept_call,
                end_call,
                room_emojis,
                emoji_asset,
                import_emoji,
                edit_emoji,
                #[cfg(desktop)]
                choose_profile_photo,
                choose_photo_source,
                save_cropped_photo,
                photo_detail,
                remove_profile_photo
            ];
            handler(invoke)
        })
        .build(context)
        .expect("Could not start Ochat");
    #[cfg(desktop)]
    shortcut_keys::start(app.handle());
    app.run(|app, event| {
        #[cfg(mobile)]
        if matches!(&event, tauri::RunEvent::WindowEvent { label, event: tauri::WindowEvent::Resumed, .. } if label == "main") {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Ok(account) = node(&app.state::<DesktopState>()).await {
                    account.network_change().await;
                }
            });
        }
        #[cfg(desktop)]
        desktop::on_event(app, &event);
        if let tauri::RunEvent::Exit = event {
            #[cfg(desktop)]
            shortcut_keys::stop();
            tauri::async_runtime::block_on(async {
                let state = app.state::<DesktopState>();
                state.effects.stop_all();
                let session = state.session.lock().await.take();
                if let Some(session) = session {
                    session.bridge.abort();
                    // Signalling a disconnected peer must not hold the profile
                    // open forever. Local effects have already been stopped.
                    let _ = tokio::time::timeout(std::time::Duration::from_secs(4), session.node.close()).await;
                }
            });
        }
    });
}

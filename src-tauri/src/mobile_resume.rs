//! A mobile document can be discarded while the native voice worker lives.
//! Only the in-memory, authenticated session is authoritative. Never open a
//! vault, start a transport or replay account creation on a document reload.
use super::*;

#[derive(Serialize)]
pub(super) struct MobileSession {
    account: AccountReply,
    voice: Option<Snapshot>,
    output: String,
    screen: Option<linux_screen::MobileScreen>,
}

#[tauri::command]
pub(super) async fn resume_mobile_session(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
) -> Reply<Option<MobileSession>> {
    let _guard = state.account_guard.lock().await;
    let Some(node) = state.session.lock().await.as_ref().map(|s| s.node.clone()) else {
        return Ok(None);
    };

    // Discard orphaned permissions and recordings. The old document cannot
    // release a held talk button or dismiss an unfinished capture picker.
    node.release_to_talk();
    let effects = &state.effects;
    effects.capture_permissions.clear();
    effects.stop_test();
    #[cfg(any(target_os = "ios", test))]
    if let Some(camera) = effects.ios_camera.lock().unwrap().take() {
        camera.stop();
    }

    let output = if node.media_busy() {
        #[cfg(target_os = "ios")]
        let current = ios_audio::current_output(&app);
        #[cfg(target_os = "android")]
        let current = android_audio::current_output(&app);
        #[cfg(desktop)]
        let current = async {
            let _ = &app;
            String::from("system")
        };
        tokio::time::timeout(Duration::from_secs(2), current)
            .await
            .unwrap_or_else(|_| "system".into())
    } else {
        "system".into()
    };
    let rooms = node.archived_rooms().map_err(error)?;
    let snapshot = node.snapshot();
    let voice = if snapshot.voice {
        Some(snapshot.clone())
    } else {
        node.snapshots().into_iter().find(|s| s.voice)
    };
    let screen = effects
        .linux_screen
        .lock()
        .unwrap()
        .as_ref()
        .and_then(|capture| capture.resume_screen(voice.as_ref()));
    Ok(Some(MobileSession {
        account: AccountReply {
            snapshot,
            rooms,
            settings: node.settings(),
            recovery_key: None,
            shortcut_error: None,
        },
        voice,
        output,
        screen,
    }))
}

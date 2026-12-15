//! Both mobile clients use the system route. A note may temporarily request
//! the receiver without opening a microphone. It must not steal an active call.
use super::*;

fn route_available(
    requested: Option<Uuid>,
    active: Option<Uuid>,
    media_busy: bool,
    capturing: bool,
) -> bool {
    match requested {
        Some(room) => active == Some(room),
        None => active.is_none() && !media_busy && !capturing,
    }
}

#[tauri::command]
pub(super) async fn set_audio_route(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    room: Option<Uuid>,
    speaker: Option<bool>,
    automatic: bool,
) -> Reply<String> {
    let _guard = state.account_guard.lock().await;
    let hub = node(&state).await?;
    if speaker.is_some() {
        let snapshots = hub.snapshots();
        let active = snapshots
            .iter()
            .find(|s| s.voice)
            .and_then(|s| s.room.as_ref().map(|room| room.id));
        let busy = snapshots.iter().any(|s| s.call.is_some());
        let capturing = state
            .effects
            .recording
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(Recording::is_capturing)
            || state
                .effects
                .test
                .lock()
                .unwrap()
                .as_ref()
                .is_some_and(|test| test.running.load(Ordering::Acquire));
        if !route_available(room, active, busy, capturing) {
            return Err(locale::text(
                locale::french(&hub.settings()),
                "This audio output is busy or the call has ended.",
                "Cette sortie audio est occupée ou l’appel est terminé.",
            )
            .into());
        }
    }
    route(&app, room, speaker, automatic).await.map_err(|_| {
        locale::text(
            locale::french(&hub.settings()),
            "This audio output is unavailable. Check your headset or try again.",
            "Cette sortie audio est indisponible. Vérifiez vos écouteurs ou réessayez.",
        )
        .into()
    })
}

pub(super) async fn route(
    app: &tauri::AppHandle,
    room: Option<Uuid>,
    speaker: Option<bool>,
    automatic: bool,
) -> Reply<String> {
    #[cfg(target_os = "android")]
    return android_audio::route(app, room, speaker, automatic).await;
    #[cfg(target_os = "ios")]
    return ios_audio::route(app, room.is_some(), speaker, automatic).await;
    #[cfg(desktop)]
    {
        // The iOS command table is also type-checked on host test builds.
        let _ = (app, room, speaker, automatic);
        Err("Mobile audio unavailable".into())
    }
}

#[test]
fn private_playback_cannot_override_a_call_or_live_recording() {
    let room = Uuid::new_v4();
    assert!(route_available(None, None, false, false));
    assert!(!route_available(None, None, false, true));
    assert!(!route_available(None, None, true, false));
    assert!(!route_available(None, Some(room), false, false));
    assert!(!route_available(Some(room), None, false, false));
    assert!(!route_available(
        Some(room),
        Some(Uuid::new_v4()),
        true,
        false
    ));
    assert!(route_available(Some(room), Some(room), true, false));
    assert!(route_available(Some(room), Some(room), false, false));
}

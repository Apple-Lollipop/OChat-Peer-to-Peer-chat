//! Android grants microphone access to the native AAudio worker only.
//! Request it at explicit capture entry points, never on a ring or on unlock.
use super::*;
use tauri::{ipc::Channel, plugin::PluginHandle};

struct Microphone {
    handle: PluginHandle<tauri::Wry>,
    stopped: Channel,
    changed: Channel,
    prompt: Mutex<()>,
}

pub(super) async fn route(
    app: &tauri::AppHandle,
    room: Option<Uuid>,
    speaker: Option<bool>,
    automatic: bool,
) -> Reply<String> {
    let owner = room.map_or_else(|| "note".into(), |id| id.to_string());
    let mic = app.state::<Microphone>();
    mic.handle
        .run_mobile_plugin_async(
            "setAudioRoute",
            serde_json::json!({
                "owner":owner, "release":speaker.is_none(),
                "speaker":speaker.unwrap_or_default(), "automatic":automatic,
                "changed": &mic.changed
            }),
        )
        .await
        .map_err(error)
}

pub(super) async fn current_output(app: &tauri::AppHandle) -> String {
    app.state::<Microphone>()
        .handle
        .run_mobile_plugin_async("currentAudioOutput", serde_json::json!({}))
        .await
        .unwrap_or_else(|_| "system".into())
}

pub(super) async fn release_all(app: &tauri::AppHandle) {
    let _: Result<bool, _> = app
        .state::<Microphone>()
        .handle
        .run_mobile_plugin_async("releaseAudioRoute", serde_json::json!({}))
        .await;
}

pub(super) fn hangup(app: &tauri::AppHandle) -> Channel {
    app.state::<Microphone>().stopped.clone()
}

pub(super) fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("ochat-audio")
        .setup(|app, api| {
            let handle = api.register_android_plugin("app.ochat.mobile", "OchatAudioPlugin")?;
            let owner = app.clone();
            let stopped = Channel::new(move |payload| {
                // A background transition always cancels local recordings and
                // permission prompts. Keep a call only when Android is providing
                // its microphone service. Hangup actions carry a specific lease.
                let target = match payload.deserialize::<serde_json::Value>() {
                    Ok(serde_json::Value::Bool(end_calls)) => {
                        owner.state::<DesktopState>().effects.stop_test();
                        if !end_calls {
                            return Ok(());
                        }
                        None
                    }
                    Ok(serde_json::Value::String(value)) => match Uuid::parse_str(&value) {
                        Ok(id) => Some(id),
                        Err(_) => return Ok(()),
                    },
                    _ => return Ok(()),
                };
                let app = owner.clone();
                tauri::async_runtime::spawn(async move {
                    let state = app.state::<DesktopState>();
                    let _guard = state.account_guard.lock().await;
                    if let Ok(hub) = node(&state).await {
                        for snapshot in hub.snapshots() {
                            let Some(room) = snapshot.room else { continue };
                            if let Some(call) = snapshot.call {
                                if call.status != "incoming"
                                    && target.is_none_or(|id| id == call.id)
                                {
                                    let _ = hub.end_call_in(Some(room.id)).await;
                                }
                            } else if snapshot.voice
                                && (target.is_none() || snapshot.voice_session == target)
                            {
                                let _ = hub.stop_voice_in(Some(room.id)).await;
                            }
                        }
                    }
                });
                Ok(())
            });
            let owner = app.clone();
            let changed = Channel::new(move |payload| {
                if let Ok(output) = payload.deserialize::<String>() {
                    let _ = owner.emit_to(
                        "main",
                        "ochat",
                        serde_json::json!({
                            "type":"audio_route",
                            "disconnected":output == "disconnected",
                            "output":output,
                        }),
                    );
                }
                Ok(())
            });
            app.manage(Microphone {
                handle,
                stopped,
                changed,
                prompt: Mutex::new(()),
            });
            Ok(())
        })
        .build()
}

// Window::is_focused is a stub on Android. A press may open the transmit gate
// only while the activity has focus and the existing permission is still valid.
pub(super) async fn focused(app: &tauri::AppHandle) -> bool {
    app.state::<Microphone>()
        .handle
        .run_mobile_plugin_async("audioFocused", serde_json::json!({}))
        .await
        .unwrap_or(false)
}

// Keep the account switch barrier through the actual device start, but never
// keep the vault unlocked while waiting for an answer to a permission dialog.
pub(super) async fn authorize<'a>(
    app: &tauri::AppHandle,
    state: &'a DesktopState,
) -> Reply<tokio::sync::MutexGuard<'a, ()>> {
    let mic = app.state::<Microphone>();
    let _prompt = mic
        .prompt
        .try_lock()
        .map_err(|_| "Microphone request pending")?;
    let epoch = state.effects.recording_epoch.load(Ordering::SeqCst);
    let french = locale::french(&node(state).await?.settings());
    let granted: bool = mic
        .handle
        .run_mobile_plugin_async(
            "requestMicrophone",
            serde_json::json!({"stopped": &mic.stopped}),
        )
        .await
        .map_err(error)?;
    let guard = state.account_guard.lock().await;
    if epoch != state.effects.recording_epoch.load(Ordering::SeqCst) {
        return Err("Microphone request cancelled".into());
    }
    if !granted {
        return Err(locale::text(
            french,
            "Allow microphone access in Android settings for Ochat.",
            "Autorisez le micro dans les réglages Android d’Ochat.",
        )
        .into());
    }
    Ok(guard)
}

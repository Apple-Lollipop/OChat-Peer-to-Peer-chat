//! Only the simulator compiles this module. The CI runner creates an empty,
//! disposable device and explicitly opts in through simctl.
use super::*;

#[path = "../tests/ios_echo.rs"]
mod ios_echo;

// Keep the other endpoint alive across WebView interactions, only for this
// opt-in disposable simulator. Never open the host computer's microphone.
static PEER: Mutex<Option<Arc<ChatNode>>> = Mutex::const_new(None);

pub(super) fn configure(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    if std::env::var("OCHAT_SIMULATOR_QA").as_deref() != Ok("1") {
        return builder;
    }
    builder.plugin(
        tauri::plugin::Builder::<tauri::Wry>::new("ochat-simulator")
            .js_init_script(include_str!("ios_smoke.js"))
            .build(),
    )
}

#[tauri::command]
pub(super) async fn ios_smoke(state: State<'_, DesktopState>, stage: String) -> Reply<()> {
    if std::env::var("OCHAT_SIMULATOR_QA").as_deref() != Ok("1") {
        return Err("Simulator test disabled".into());
    }
    match stage.as_str() {
        "exchange" => {
            let client = node(&state).await?;
            let peer = ios_echo::echo(&client).await.map_err(error)?;
            *PEER.lock().await = Some(peer);
            Ok(())
        }
        "ring" | "cancel" | "declined" => {
            let client = node(&state).await?;
            let peer = PEER.lock().await.clone().ok_or("Missing test peer")?;
            if stage == "ring" {
                return peer.call_peer().await.map_err(error);
            }
            if stage == "cancel" {
                peer.end_call().await.map_err(error)?;
            }
            ios_echo::no_call(&client, &peer).await.map_err(error)?;
            if stage == "declined" {
                PEER.lock().await.take();
                peer.close().await;
            }
            Ok(())
        }
        "boot" | "account" | "unlock" | "peer" | "incoming" | "cancelled" | "answer" | "denied"
        | "history" | "group" | "group-call" | "voice-message" | "audio-idle" | "created"
        | "restored" => {
            if stage == "audio-idle"
                && (node(&state).await?.media_busy()
                    || state.effects.recording.lock().unwrap().is_some())
            {
                return Err("Unexpected simulator audio session".into());
            }
            std::fs::write(std::env::temp_dir().join("ochat-smoke"), stage).map_err(error)
        }
        _ => Err("Invalid simulator stage".into()),
    }
}

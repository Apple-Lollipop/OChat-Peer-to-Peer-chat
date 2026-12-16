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
        "failure" => {
            std::fs::write(std::env::temp_dir().join("ochat-smoke-failed"), b"1").map_err(error)
        }
        "web-reload" | "web-resume" | "web-lock" | "ring-sent" | "ring-received"
        | "ring-visible" | "cancelling" | "cancel-received" | "boot" | "account" | "unlock"
        | "peer" | "incoming" | "cancelled" | "answer" | "denied" | "history" | "group"
        | "group-call" | "voice-message" | "audio-idle" | "created" | "tor-config"
        | "tor-unlock" | "tor-active" | "tor-stop" | "tor-closed" | "restored" => {
            if stage == "audio-idle"
                && (node(&state).await?.media_busy()
                    || state.effects.recording.lock().unwrap().is_some())
            {
                return Err("Unexpected simulator audio session".into());
            }
            let tmp = std::env::temp_dir();
            std::fs::write(tmp.join("ochat-smoke"), &stage).map_err(error)?;
            if stage == "tor-active" && std::env::var("OCHAT_TOR_PROBE").as_deref() == Ok("1") {
                // A failed external service is inconclusive. A negative Tor
                // verdict must fail the job. Never persist an IP or a contact ID.
                let verdict = match ochat_core::privacy::simulator_tor_check().await {
                    Ok(true) => "verified",
                    Ok(false) => "failed",
                    Err(_) => "unavailable",
                };
                // A cold Tor bootstrap may outlast several relay reconnect
                // backoffs. Bound the total wait without changing user timeouts.
                let client = node(&state).await?;
                let mut relay = "unavailable";
                for _ in 0..6 {
                    if client.contact_id().await.is_ok() {
                        relay = "online";
                        break;
                    }
                }
                std::fs::write(tmp.join("ochat-tor-smoke"), format!("{verdict} {relay}"))
                    .map_err(error)?;
            }
            if stage == "tor-closed"
                && (!ochat_core::privacy::enabled() || ochat_core::privacy::ready())
            {
                return Err("Invalid Tor policy after locking account".into());
            }
            Ok(())
        }
        _ => Err("Invalid simulator stage".into()),
    }
}

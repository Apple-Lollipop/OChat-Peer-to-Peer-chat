//! Only the simulator compiles this module. The CI runner creates an empty,
//! disposable device and explicitly opts in through simctl.
use super::*;

#[path = "../tests/ios_echo.rs"]
mod ios_echo;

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
            ios_echo::echo(&client).await.map_err(error)
        }
        "boot" | "account" | "unlock" | "peer" | "history" | "created" | "restored" => {
            std::fs::write(std::env::temp_dir().join("ochat-smoke"), stage).map_err(error)
        }
        _ => Err("Invalid simulator stage".into()),
    }
}

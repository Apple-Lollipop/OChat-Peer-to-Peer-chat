//! Only the simulator (and host unit tests) compile this module. The CI runner
//! creates an empty, disposable device and explicitly opts in through simctl.
use super::*;

async fn echo(phone: &Arc<ChatNode>) -> anyhow::Result<()> {
    let peer = ChatNode::start("Simulator peer", false).await?;
    let invite = peer.create_room("Simulator", 2).await?;
    let mut incoming = peer.subscribe();
    let mut responses = phone.subscribe();
    phone.join(&invite).await?;
    let phone_id = phone.id();
    let peer_id = peer.id();
    phone.send_text("Bonjour 👋").await?;
    tokio::time::timeout(Duration::from_secs(20), async {
        loop {
            if let Event::Message { peer, text, .. } = incoming.recv().await?
                && peer == phone_id
                && text == "Bonjour 👋"
            {
                break;
            }
        }
        peer.send_text("Réponse 🐈").await?;
        loop {
            if let Event::Message { peer, text, .. } = responses.recv().await?
                && peer == peer_id
                && text == "Réponse 🐈"
            {
                break;
            }
        }
        Ok::<(), anyhow::Error>(())
    })
    .await??;
    peer.close().await;
    Ok(())
}

#[cfg(all(target_os = "ios", target_abi = "sim"))]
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

#[cfg(all(target_os = "ios", target_abi = "sim"))]
#[tauri::command]
pub(super) async fn ios_smoke(state: State<'_, DesktopState>, stage: String) -> Reply<()> {
    if std::env::var("OCHAT_SIMULATOR_QA").as_deref() != Ok("1") {
        return Err("Simulator test disabled".into());
    }
    match stage.as_str() {
        "exchange" => {
            let client = node(&state).await?;
            echo(&client).await.map_err(error)
        }
        "boot" | "account" | "unlock" | "peer" | "history" | "created" | "restored" => {
            std::fs::write(std::env::temp_dir().join("ochat-smoke"), stage).map_err(error)
        }
        _ => Err("Invalid simulator stage".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn simulator_echo_roundtrip() {
        tauri::async_runtime::block_on(async {
            let phone = ChatNode::start("Simulator phone", false).await.unwrap();
            echo(&phone).await.unwrap();
            phone.close().await;
        });
    }
}

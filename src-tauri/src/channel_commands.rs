use super::*;
use ochat_core::channels::{Channel, ChannelKind};

#[tauri::command]
pub async fn join_voice_channel(
    _app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    room: Uuid,
    channel: Uuid,
    muted: Option<bool>,
) -> Reply<()> {
    #[cfg(target_os = "android")]
    let _guard = android_audio::authorize(&_app, &state).await?;
    state.effects.stop_test();
    #[cfg(desktop)]
    state.effects.capture_permissions.clear();
    node(&state)
        .await?
        .join_voice_with_mic(room, channel, muted)
        .await
        .map_err(error)
}

#[tauri::command]
pub async fn list_channels(state: State<'_, DesktopState>, room: Uuid) -> Reply<Vec<Channel>> {
    node(&state).await?.list_channels(room).map_err(error)
}
#[tauri::command]
pub async fn select_text_channel(
    state: State<'_, DesktopState>,
    room: Uuid,
    channel: Uuid,
) -> Reply<Option<Snapshot>> {
    node(&state)
        .await?
        .select_text_channel(room, channel)
        .map_err(error)
}
#[tauri::command]
pub async fn channel_view(
    state: State<'_, DesktopState>,
    room: Uuid,
) -> Reply<ochat_core::channels::ChannelView> {
    node(&state).await?.channel_view(room).map_err(error)
}
#[tauri::command]
pub async fn create_channel(
    state: State<'_, DesktopState>,
    room: Uuid,
    name: String,
    kind: ChannelKind,
) -> Reply<Channel> {
    #[cfg(target_os = "ios")]
    if kind != ChannelKind::Text {
        return Err("Only text channels can be created on this iPhone build".into());
    }
    node(&state)
        .await?
        .create_channel(room, &name, kind)
        .await
        .map_err(error)
}
#[tauri::command]
pub async fn edit_channel(
    state: State<'_, DesktopState>,
    room: Uuid,
    channel: Uuid,
    name: String,
    order: u32,
    deleted: bool,
) -> Reply<()> {
    node(&state)
        .await?
        .edit_channel(room, channel, &name, order, deleted)
        .await
        .map_err(error)
}

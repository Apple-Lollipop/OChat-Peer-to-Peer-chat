use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};

#[cfg(target_os = "android")]
async fn pick_image(
    app: &tauri::AppHandle,
    state: &DesktopState,
    account: &Arc<ChatNode>,
) -> Reply<Option<Vec<u8>>> {
    let Some(document) = android_documents::pick(app, "image/*", 10 * 1024 * 1024).await? else {
        return Ok(None);
    };
    let bytes = tokio::fs::read(document.path()).await.map_err(error)?;
    if !Arc::ptr_eq(&node(state).await?, account) {
        return Err("The account changed while selecting the image".into());
    }
    Ok(Some(bytes))
}

#[cfg(target_os = "android")]
#[tauri::command]
pub async fn choose_photo_source(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    profile: bool,
) -> Reply<Option<ochat_core::photo::PhotoSource>> {
    let account = node(&state).await?;
    let Some(bytes) = pick_image(&app, &state, &account).await? else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        ochat_core::photo::prepare(&bytes, profile)
            .map(Some)
            .map_err(error)
    })
    .await
    .map_err(error)?
}

#[cfg(target_os = "android")]
#[tauri::command]
pub async fn set_room_illustration(
    state: State<'_, DesktopState>,
    room: Uuid,
    remove: bool,
) -> Reply<bool> {
    if !remove {
        return Err("Use the image picker to crop the room illustration".into());
    }
    node(&state)
        .await?
        .set_room_illustration(room, None)
        .await
        .map_err(error)?;
    Ok(true)
}

#[cfg(target_os = "android")]
#[tauri::command]
pub async fn import_personal_emoji(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    name: String,
) -> Reply<bool> {
    let account = node(&state).await?;
    let Some(bytes) = pick_image(&app, &state, &account).await? else {
        return Ok(false);
    };
    tauri::async_runtime::spawn_blocking(move || {
        account.edit_personal_emoji(None, &name, Some(bytes), false)
    })
    .await
    .map_err(error)?
    .map_err(error)?;
    Ok(true)
}

#[cfg(target_os = "android")]
#[tauri::command]
pub async fn import_emoji(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    name: String,
) -> Reply<bool> {
    let account = node(&state).await?;
    let room = account.snapshot().room.ok_or("Choose a room")?.id;
    let Some(bytes) = pick_image(&app, &state, &account).await? else {
        return Ok(false);
    };
    if account
        .snapshot()
        .room
        .is_none_or(|current| current.id != room)
    {
        return Err("The room changed while choosing an image".into());
    }
    account
        .edit_emoji(None, &name, Some(bytes), false)
        .await
        .map_err(error)?;
    Ok(true)
}
#[cfg(desktop)]
#[tauri::command]
pub async fn choose_photo_source(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    profile: bool,
) -> Reply<Option<ochat_core::photo::PhotoSource>> {
    let french = locale::french(&node(&state).await?.settings());
    let selected = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title(if profile {
                locale::text(
                    french,
                    "Choose your profile photo",
                    "Choisir votre photo de profil",
                )
            } else {
                locale::text(
                    french,
                    "Choose room illustration",
                    "Choisir l’image du groupe",
                )
            })
            .add_filter("Image", &["png", "jpg", "jpeg", "webp", "gif"][..])
            .blocking_pick_file()
    })
    .await
    .map_err(error)?;
    let Some(path) = selected else {
        return Ok(None);
    };
    let path = path.into_path().map_err(error)?;
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Read;
        let mut bytes = Vec::new();
        std::fs::File::open(path)
            .map_err(error)?
            .take(10 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(error)?;
        ochat_core::photo::prepare(&bytes, profile)
            .map(Some)
            .map_err(error)
    })
    .await
    .map_err(error)?
}
#[tauri::command]
pub async fn save_cropped_photo(
    state: State<'_, DesktopState>,
    profile: bool,
    room: Option<Uuid>,
    source: String,
    crop: ochat_core::photo::CropRect,
) -> Reply<()> {
    if source.len() > 10 * 1024 * 1024 * 4 / 3 + 4 {
        return Err("Choose an image smaller than 10 MiB".into());
    }
    let _guard = state.account_guard.lock().await;
    let account = node(&state).await?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let bytes = STANDARD.decode(source).map_err(error)?;
        ochat_core::photo::crop(&bytes, crop, profile).map_err(error)
    })
    .await
    .map_err(error)??;
    if profile {
        account.set_profile_photo(Some(bytes)).await.map_err(error)
    } else {
        account
            .set_room_illustration(room.ok_or("Choose a room")?, Some(bytes))
            .await
            .map_err(error)
    }
}

#[tauri::command]
pub async fn photo_detail(state: State<'_, DesktopState>, hash: String) -> Reply<Option<String>> {
    let account = node(&state).await?;
    tauri::async_runtime::spawn_blocking(move || account.photo_detail(&hash).map_err(error))
        .await
        .map_err(error)?
}

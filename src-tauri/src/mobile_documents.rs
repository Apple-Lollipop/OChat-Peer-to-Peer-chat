//! Native pickers own external paths on both platforms. Only private copies
//! are used by the shared validation, account and conversation checks.
use super::*;
use serde_json::json;
use std::path::Path;

const FILE_LIMIT: u64 = 2 * 1024 * 1024 * 1024;

#[cfg(target_os = "android")]
struct Documents {
    handle: tauri::plugin::PluginHandle<tauri::Wry>,
    picker: Mutex<()>,
}

#[cfg(target_os = "android")]
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::<tauri::Wry>::new("ochat-documents")
        .setup(|app, api| {
            let handle = api.register_android_plugin("app.ochat.mobile", "OchatDocumentsPlugin")?;
            app.manage(Documents {
                handle,
                picker: Mutex::new(()),
            });
            Ok(())
        })
        .build()
}

#[cfg(target_os = "android")]
impl Documents {
    // Keep concurrent pickers and send confirmations from overlapping.
    async fn dialog<T: serde::de::DeserializeOwned>(
        &self,
        command: &'static str,
        args: serde_json::Value,
    ) -> Reply<T> {
        let _guard = self
            .picker
            .try_lock()
            .map_err(|_| "Finish the open document dialog first")?;
        self.handle
            .run_mobile_plugin_async(command, args)
            .await
            .map_err(error)
    }
}

/// One private, short-lived directory per request. Never use a document
/// provider's display name until it has been checked as a single component.
pub struct Document {
    dir: tempfile::TempDir,
    path: PathBuf,
}

impl Document {
    fn new(app: &tauri::AppHandle) -> Reply<Self> {
        let base = app
            .path()
            .app_cache_dir()
            .map_err(error)?
            .join("ochat-documents");
        std::fs::create_dir_all(&base).map_err(error)?;
        let dir = tempfile::Builder::new()
            .prefix("")
            .rand_bytes(16)
            .tempdir_in(base)
            .map_err(error)?;
        let path = dir.path().join("item");
        Ok(Self { dir, path })
    }

    #[cfg(target_os = "android")]
    fn token(&self) -> &str {
        self.dir.path().file_name().unwrap().to_str().unwrap()
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn name(&self) -> &str {
        self.path.file_name().unwrap().to_str().unwrap()
    }
}

pub async fn pick(app: &tauri::AppHandle, mime: &str, limit: u64) -> Reply<Option<Document>> {
    pick_document(app, mime, SelectionMode::File(limit)).await
}

enum SelectionMode {
    File(u64),
    Backup(u64),
}

// Only the native backup command can request a stream without a byte cap.
// The storage provider's name, extension and MIME cannot change that policy.
async fn pick_document(
    app: &tauri::AppHandle,
    mime: &str,
    mode: SelectionMode,
) -> Reply<Option<Document>> {
    let (limit, revision) = match mode {
        SelectionMode::File(limit) => (Some(limit), None),
        SelectionMode::Backup(revision) => (None, Some(revision.to_string())),
    };
    let mut doc = Document::new(app)?;
    #[cfg(target_os = "android")]
    let name: Option<String> = app
        .state::<Documents>()
        .dialog(
            "pickDocument",
            json!({
                "token": doc.token(), "mime": mime, "limit": limit,
                "backup": revision.is_some(), "revision": revision
            }),
        )
        .await?;
    #[cfg(target_os = "ios")]
    let name = {
        let _ = revision;
        ios_documents::pick(app, doc.path(), mime == "image/*", limit).await?
    };
    let Some(name) = name else {
        return Ok(None);
    };
    let meta = doc.path.symlink_metadata().map_err(error)?;
    if !meta.is_file() || limit.is_some_and(|max| meta.len() > max) {
        return Err("Invalid document or file too large".into());
    }
    let path = doc
        .dir
        .path()
        .join(chat_media_commands::document_name(&name)?);
    if doc.path != path {
        std::fs::rename(&doc.path, &path).map_err(error)?;
        doc.path = path;
    }
    Ok(Some(doc))
}

/// Build the copy off the UI thread after the user picks a destination.
/// If the account changed while the picker was open, no data is exported.
pub async fn save<T: Send + 'static>(
    app: &tauri::AppHandle,
    state: &DesktopState,
    account: &Arc<Vault>,
    name: &str,
    write: impl FnOnce(&Path) -> Reply<T> + Send + 'static,
) -> Reply<Option<T>> {
    save_document(app, state, account, name, false, write).await
}

async fn save_document<T: Send + 'static>(
    app: &tauri::AppHandle,
    state: &DesktopState,
    account: &Arc<Vault>,
    name: &str,
    backup: bool,
    write: impl FnOnce(&Path) -> Reply<T> + Send + 'static,
) -> Reply<Option<T>> {
    let name = chat_media_commands::document_name(name)?;
    #[cfg(target_os = "android")]
    let mobile = app.state::<Documents>();
    #[cfg(target_os = "android")]
    let uri: Option<String> = mobile
        .dialog("createDocument", json!({"name": name}))
        .await?;
    #[cfg(target_os = "android")]
    let Some(uri) = uri else {
        return Ok(None);
    };
    if !Arc::ptr_eq(account, &vault(state).await?) {
        return Err("Account changed".into());
    }
    let doc = Document::new(app)?;
    #[cfg(target_os = "ios")]
    let doc = {
        let mut doc = doc;
        doc.path = doc.dir.path().join(name);
        doc
    };
    let (doc, value) =
        tauri::async_runtime::spawn_blocking(move || write(doc.path()).map(|value| (doc, value)))
            .await
            .map_err(error)??;
    if !Arc::ptr_eq(account, &vault(state).await?) {
        return Err("Account changed".into());
    }
    #[cfg(target_os = "ios")]
    {
        let _ = backup;
        if !ios_documents::save(app, doc.path()).await? {
            return Ok(None);
        }
    }
    #[cfg(target_os = "android")]
    mobile
        .handle
        .run_mobile_plugin_async::<()>(
            "writeDocument",
            json!({"uri": uri, "token": doc.token(), "backup": backup}),
        )
        .await
        .map_err(error)?;
    Ok(Some(value))
}

#[tauri::command]
pub async fn export_backup(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
) -> Reply<Option<u8>> {
    let account = vault(&state).await?;
    let source = account.clone();
    save_document(
        &app,
        &state,
        &account,
        "ochat.ochat-backup",
        true,
        move |path| {
            source
                .export_versioned(path)
                .map_err(backup_selection::report)
        },
    )
    .await
}

#[tauri::command]
pub async fn choose_backup(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
) -> Reply<Option<String>> {
    let revision = backup_selection::begin(&state).await?;
    let Some(document) = pick_document(&app, "*/*", SelectionMode::Backup(revision)).await? else {
        return Ok(None);
    };
    backup_selection::validate(document.path())?;
    let name = document.name().to_owned();
    Ok(
        backup_selection::finish(&state, revision, Arc::new(document))
            .await
            .then_some(name),
    )
}

#[cfg(target_os = "android")]
pub(super) async fn cancel_backup_read(app: &tauri::AppHandle, revision: u64) {
    // This must bypass the modal picker guard, held until the stream ends.
    let _ = app
        .state::<Documents>()
        .handle
        .run_mobile_plugin_async::<()>(
            "cancelBackupRead",
            json!({"revision": revision.to_string()}),
        )
        .await;
}

#[tauri::command]
pub async fn send_file(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    reply_to: Option<ochat_core::conversations::MessageRef>,
    locale: Option<String>,
) -> Reply<bool> {
    let sender = node(&state).await?;
    let snapshot = sender.snapshot();
    let conversation = snapshot.room.ok_or("Choose a conversation first")?;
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
    let Some(doc) = pick(&app, "*/*", FILE_LIMIT).await? else {
        return Ok(false);
    };
    if !Arc::ptr_eq(&sender, &node(&state).await?) {
        return Ok(false);
    }
    let name = doc.name();
    let size = doc.path().metadata().map_err(error)?.len();
    let message = if french {
        format!("Envoyer à {destination} ?\n\n{name}\n{size} octets")
    } else {
        format!("Send to {destination}?\n\n{name}\n{size} bytes")
    };
    #[cfg(target_os = "android")]
    let approved: bool = app
        .state::<Documents>()
        .dialog("confirmSend", json!({"french": french, "message": message}))
        .await?;
    #[cfg(target_os = "ios")]
    let approved = ios_documents::confirm(&app, &message, french).await?;
    if !approved {
        return Ok(false);
    }
    let current = node(&state).await?;
    let view = current.snapshot();
    if !Arc::ptr_eq(&sender, &current)
        || view.room.is_none_or(|r| r.id != room)
        || view.text_channel != channel
    {
        return Err("The selected conversation changed".into());
    }
    send_chat_path(&sender, room, channel, doc.path().to_owned(), reply_to).await
}

#[tauri::command]
pub async fn receive_file(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    room: Uuid,
    peer: String,
    id: Uuid,
) -> Reply<bool> {
    let account = vault(&state).await?;
    let client = node(&state).await?.room_node(room).map_err(error)?;
    let offer = client.incoming_offer(&peer, id).map_err(error)?;
    client
        .receive_attachment(&peer, id)
        .await
        .map_err(|e| format!("{e:#}"))?;
    // Receipt is final. Even if exporting fails, the user can retry the copy
    // from this message without re-downloading or accepting the offer again.
    if Arc::ptr_eq(&account, &vault(&state).await?)
        && save_chat_media(app.clone(), state.clone(), room, peer, id, offer.name)
            .await
            .is_err()
        && Arc::ptr_eq(&account, &vault(&state).await?)
    {
        let text = locale::text(
            locale::french(&client.settings()),
            "File received. The copy could not be saved. Check access and free space, then try Save a copy.",
            "Fichier reçu. Vérifiez les autorisations et l’espace disponible, puis réessayez avec Enregistrer une copie.",
        );
        let _ = app.emit_to("main", "ochat", json!({"type": "notice", "text": text}));
    }
    Ok(true)
}

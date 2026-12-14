//! Serves verified local files to the chat player. Nothing is fetched from the peer here.
use super::*;
use desktop::TransferRecord;
use ochat_core::{
    StoredMedia,
    chat_media::{MAX_MEDIA_PREVIEW, MEDIA_CHUNK, MEDIA_SNIFF_LEN, media_mime},
};
use std::io::{Read, Seek, SeekFrom};
use std::{io::Write, path::Path};
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;

const UNAVAILABLE: &str = "This file is no longer available";

/// SAF display names and remote offer names are untrusted metadata.
#[cfg(any(test, target_os = "android"))]
pub(super) fn document_name(name: &str) -> Reply<&str> {
    let name = name.trim();
    if matches!(name, "" | "." | "..")
        || name.len() > 255
        || name.contains(['/', '\\'])
        || name.chars().any(|c| {
            c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
    {
        return Err("Invalid document name".into());
    }
    Ok(name)
}

#[test]
fn document_names_are_bounded_single_components() {
    for name in [
        "",
        "  ",
        ".",
        " .. ",
        "../report",
        "/data/test",
        "C:\\test",
        "first\0last",
        "a\nb",
        "safe\u{202e}exe.pdf",
        "b\u{2066}c",
    ] {
        assert!(document_name(name).is_err(), "{name:?}");
    }
    assert!(document_name(&"é".repeat(128)).is_err());
    assert_eq!(document_name(" devis été.pdf ").unwrap(), "devis été.pdf");
    assert_eq!(document_name("photo 👋.jpg").unwrap(), "photo 👋.jpg");
}

#[derive(Serialize)]
pub struct ChatMediaInfo {
    size: u64,
    mime: &'static str,
    too_large: bool,
}

enum ChatMediaSource {
    Offered(Arc<ochat_core::ChatNode>),
    Stored(StoredMedia),
    Download { path: PathBuf, size: u64 },
}

impl ChatMediaSource {
    /// Returns the total size and the bytes at `position`, up to `max`.
    fn read(&self, id: Uuid, position: u64, max: usize) -> Result<Option<(u64, Vec<u8>)>, String> {
        match self {
            Self::Offered(client) => client.read_offered_file(id, position, max).map_err(error),
            Self::Stored(video) => video.read(position, max).map(Some).map_err(error),
            Self::Download { path, size } => {
                let mut file = std::fs::File::open(path)
                    .map_err(|_| "This file was moved or deleted from its saved location")?;
                if !file.metadata().map_err(error)?.is_file()
                    || file.metadata().map_err(error)?.len() != *size
                {
                    return Err("This file changed after it was received".into());
                }
                file.seek(SeekFrom::Start(position)).map_err(error)?;
                let mut bytes = Vec::with_capacity(max.min(size.saturating_sub(position) as usize));
                file.take(max as u64)
                    .read_to_end(&mut bytes)
                    .map_err(error)?;
                Ok(Some((*size, bytes)))
            }
        }
    }
}

/// A received file counts only once its own sender's transfer finished verification.
async fn source(
    state: &DesktopState,
    room: Uuid,
    peer: &str,
    id: Uuid,
) -> Reply<Option<ChatMediaSource>> {
    let account = vault(state).await?;
    if account
        .get::<ochat_core::message_tools::Update>(&format!("updates/{room}/{peer}/{id}/edit"))
        .map_err(error)?
        .is_some_and(|update| update.deleted())
    {
        return Ok(None);
    }
    if let Ok(client) = node(state).await?.room_node(room) {
        if client.id() == peer && client.read_offered_file(id, 0, 0).map_err(error)?.is_some() {
            return Ok(Some(ChatMediaSource::Offered(client)));
        }
    }
    if let Some(video) = StoredMedia::open(&account, room, peer, id).map_err(error)? {
        return Ok(Some(ChatMediaSource::Stored(video)));
    }
    let Some(record) = account
        .get::<TransferRecord>(&format!("desktop_transfer/{room}/{id}/{peer}"))
        .map_err(error)?
        .filter(|record| record.status == "received")
    else {
        return Ok(None);
    };
    Ok(
        desktop::download_path(&account, room, peer, id)?.map(|path| ChatMediaSource::Download {
            path,
            size: record.total,
        }),
    )
}

async fn read(
    source: ChatMediaSource,
    id: Uuid,
    position: u64,
    max: usize,
) -> Reply<Option<(u64, Vec<u8>)>> {
    tauri::async_runtime::spawn_blocking(move || source.read(id, position, max))
        .await
        .map_err(error)?
}

/// `None` leaves the message as a plain file card.
#[tauri::command]
pub async fn chat_media_info(
    state: State<'_, DesktopState>,
    room: Uuid,
    peer: String,
    id: Uuid,
) -> Reply<Option<ChatMediaInfo>> {
    let Some(source) = source(&state, room, &peer, id).await? else {
        return Ok(None);
    };
    let Ok(Some((size, prefix))) = read(source, id, 0, MEDIA_SNIFF_LEN).await else {
        return Ok(None);
    };
    Ok(media_mime(&prefix).map(|mime| ChatMediaInfo {
        size,
        mime,
        too_large: size > MAX_MEDIA_PREVIEW,
    }))
}

#[tauri::command]
pub async fn chat_media_chunk(
    state: State<'_, DesktopState>,
    room: Uuid,
    peer: String,
    id: Uuid,
    offset: u64,
) -> Reply<tauri::ipc::Response> {
    let source = source(&state, room, &peer, id).await?.ok_or(UNAVAILABLE)?;
    let (size, bytes) = read(source, id, offset, MEDIA_CHUNK)
        .await?
        .ok_or(UNAVAILABLE)?;
    if size > MAX_MEDIA_PREVIEW {
        return Err("This file is too large to play in chat".into());
    }
    Ok(tauri::ipc::Response::new(bytes))
}

/// Downloads accepted audio or video into encrypted app storage instead of asking where to save it.
#[tauri::command]
pub async fn receive_chat_media(
    state: State<'_, DesktopState>,
    room: Uuid,
    peer: String,
    id: Uuid,
) -> Reply<bool> {
    node(&state)
        .await?
        .room_node(room)
        .map_err(error)?
        .receive_media(&peer, id)
        .await
        .map_err(|e| format!("{e:#}"))?;
    Ok(true)
}

fn write_copy(source: &ChatMediaSource, id: Uuid, destination: &Path) -> Reply<()> {
    let parent = destination.parent().ok_or("Choose a destination folder")?;
    let mut staged = tempfile::NamedTempFile::new_in(parent).map_err(error)?;
    {
        let output = staged.as_file_mut();
        let mut offset = 0;
        loop {
            let (size, bytes) = source.read(id, offset, MEDIA_CHUNK)?.ok_or(UNAVAILABLE)?;
            output.write_all(&bytes).map_err(error)?;
            offset += bytes.len() as u64;
            if offset >= size {
                break;
            }
            if bytes.is_empty() {
                return Err("The file ended unexpectedly".to_string());
            }
        }
        output.sync_all().map_err(error)?;
    }
    staged.persist_noclobber(destination).map_err(|failure| {
        if failure.error.kind() == std::io::ErrorKind::AlreadyExists {
            "This file already exists. Choose another name".to_owned()
        } else {
            error(failure.error)
        }
    })?;
    Ok(())
}

#[test]
fn media_copies_leave_existing_files_intact_and_remove_incomplete_output() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("source");
    let target = dir.path().join("copy");
    let id = Uuid::new_v4();
    let existing = dir.path().join(format!(".ochat-{id}.copy"));
    std::fs::write(&path, "original").unwrap();
    std::fs::write(&existing, "unrelated").unwrap();
    std::fs::write(&target, "keep").unwrap();
    let source = ChatMediaSource::Download {
        path: path.clone(),
        size: 8,
    };
    assert!(write_copy(&source, id, &target).is_err());
    assert_eq!(std::fs::read(&target).unwrap(), b"keep");
    assert_eq!(std::fs::read(&existing).unwrap(), b"unrelated");
    let fresh = dir.path().join("new");
    write_copy(&source, id, &fresh).unwrap();
    assert_eq!(std::fs::read(&fresh).unwrap(), b"original");
    std::fs::write(&path, "changed").unwrap();
    assert!(write_copy(&source, id, &dir.path().join("interrupted")).is_err());
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 4);
}

/// Saves a copy wherever the user chooses. Returns false when the dialog is cancelled.
#[cfg(desktop)]
#[tauri::command]
pub async fn save_chat_media(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    room: Uuid,
    peer: String,
    id: Uuid,
    name: String,
) -> Reply<bool> {
    let account = vault(&state).await?;
    let french = locale::french(&node(&state).await?.settings());
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title(locale::text(
                french,
                "Save a copy — choose a new file name",
                "Enregistrer une copie — choisissez un nouveau nom de fichier",
            ))
            .set_file_name(&name)
            .blocking_save_file()
    })
    .await
    .map_err(error)?;
    let Some(picked) = picked else {
        return Ok(false);
    };
    let destination = picked.into_path().map_err(error)?;
    if !Arc::ptr_eq(&account, &vault(&state).await?) {
        return Err(UNAVAILABLE.into());
    }
    let source = source(&state, room, &peer, id).await?.ok_or(UNAVAILABLE)?;
    let target = destination.clone();
    tauri::async_runtime::spawn_blocking(move || write_copy(&source, id, &target))
        .await
        .map_err(error)??;
    account
        .put(
            &format!("desktop_download/{room}/{id}/{peer}"),
            &destination,
        )
        .map_err(error)?;
    Ok(true)
}

#[cfg(target_os = "android")]
#[tauri::command]
pub async fn save_chat_media(
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    room: Uuid,
    peer: String,
    id: Uuid,
    name: String,
) -> Reply<bool> {
    let account = vault(&state).await?;
    let source = source(&state, room, &peer, id).await?.ok_or(UNAVAILABLE)?;
    let saved = android_documents::save(&app, &state, &account, &name, move |path| {
        write_copy(&source, id, path)
    })
    .await?;
    Ok(saved.is_some())
}

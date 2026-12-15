use std::{fs, io, path::Path};

use serde::{Deserialize, Serialize};
use tauri::Manager;
use tempfile::NamedTempFile;

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Action {
    Open,
    Increment,
}

#[derive(Default, Deserialize, Serialize)]
struct Counts {
    launches: u32,
    counter: u32,
}

// Read the file every time, including on launch, to exercise the sandbox itself.
fn update(profile: &Path, action: Action) -> io::Result<Counts> {
    fs::create_dir_all(profile)?;
    let path = profile.join("probe.json");
    let mut counts: Counts = match fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes)?,
        Err(e) if e.kind() == io::ErrorKind::NotFound => Counts::default(),
        Err(e) => return Err(e),
    };
    let number = match action {
        Action::Open => &mut counts.launches,
        Action::Increment => &mut counts.counter,
    };
    *number = number.checked_add(1).ok_or(io::ErrorKind::InvalidData)?;

    // Keep the previous value intact if a write fails or the app is terminated.
    let mut pending = NamedTempFile::new_in(profile)?;
    serde_json::to_writer(&mut pending, &counts)?;
    pending.as_file().sync_all()?;
    pending.persist(path)?;
    Ok(counts)
}

#[cfg(target_os = "ios")]
fn build_number() -> String {
    use objc2_foundation::{NSBundle, NSString, ns_string};

    NSBundle::mainBundle()
        .objectForInfoDictionaryKey(ns_string!("CFBundleVersion"))
        .and_then(|value| value.downcast_ref::<NSString>().map(ToString::to_string))
        .unwrap_or_else(|| "inconnue".into())
}

#[cfg(not(target_os = "ios"))]
fn build_number() -> String {
    env!("CARGO_PKG_VERSION").into()
}

#[tauri::command]
fn record(app: tauri::AppHandle, action: Action) -> Result<(Counts, String), &'static str> {
    let profile = app
        .path()
        .app_data_dir()
        .map_err(|_| "Dossier de l’application inaccessible.")?;
    let counts = update(&profile, action).map_err(|_| "Impossible d’enregistrer le compteur.")?;
    Ok((counts, build_number()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![record])
        .run(tauri::generate_context!())
        .expect("Failed to start OchatProbe");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relaunch_preserves_manual_counter() -> io::Result<()> {
        let dir = tempfile::tempdir()?;
        let profile = dir.path().join("probe");
        let first = update(&profile, Action::Open)?;
        assert_eq!((first.launches, first.counter), (1, 0));
        update(&profile, Action::Increment)?;
        let saved = update(&profile, Action::Increment)?;
        assert_eq!((saved.launches, saved.counter), (1, 2));
        let reopened = update(&profile, Action::Open)?;
        assert_eq!((reopened.launches, reopened.counter), (2, 2));
        Ok(())
    }

    #[test]
    fn damaged_file_is_not_reset() -> io::Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("probe.json");
        fs::write(&path, "broken")?;
        assert!(update(dir.path(), Action::Open).is_err());
        assert_eq!(fs::read_to_string(path)?, "broken");
        Ok(())
    }
}

//! A picker can return after the user has left the import form or signed in.
//! Keep the native handle private and discard any result from a previous form.
use super::{DesktopState, Reply};
use std::io::ErrorKind;
use std::path::Path;

#[cfg(target_os = "android")]
type Selected = std::sync::Arc<super::android_documents::Document>;
#[cfg(not(target_os = "android"))]
type Selected = std::path::PathBuf;

#[derive(Default)]
pub(super) struct Selection {
    revision: u64,
    file: Option<Selected>,
}

impl Selection {
    #[cfg(target_os = "android")]
    pub(super) fn cancel(&mut self) -> u64 {
        let revision = self.revision;
        self.take();
        revision
    }

    pub(super) fn take(&mut self) -> Option<Selected> {
        self.revision = self.revision.wrapping_add(1);
        self.file.take()
    }

    pub(super) fn selected(&self) -> Option<Selected> {
        self.file.clone()
    }

    fn set(&mut self, revision: u64, file: Selected) -> bool {
        if self.revision != revision {
            return false;
        }
        self.file = Some(file);
        true
    }
}

pub(super) async fn begin(state: &DesktopState) -> Reply<u64> {
    let _guard = state.account_guard.lock().await;
    if state.session.lock().await.is_some() {
        return Err("Lock your account before importing a backup".into());
    }
    let mut selected = state.pending_backup.lock().await;
    selected.take();
    Ok(selected.revision)
}

pub(super) async fn finish(state: &DesktopState, revision: u64, file: Selected) -> bool {
    let _guard = state.account_guard.lock().await;
    state.session.lock().await.is_none() && state.pending_backup.lock().await.set(revision, file)
}

pub(super) fn validate(path: &Path) -> Reply<()> {
    match path.metadata() {
        Ok(meta) if meta.is_file() && meta.len() > 0 => Ok(()),
        Ok(_) => Err("Invalid backup file".into()),
        Err(_) => Err("Backup was interrupted. Choose the file again.".into()),
    }
}

pub(super) fn report(error: anyhow::Error) -> String {
    // Keep recovery-key, unsupported-version and validation errors distinct
    // from native filesystem failures and SQLite's SQLITE_FULL.
    if error.chain().any(|cause| {
        cause.downcast_ref::<std::io::Error>().is_some_and(|io| {
            matches!(io.kind(), ErrorKind::StorageFull | ErrorKind::QuotaExceeded)
        }) || cause.to_string().contains("database or disk is full")
    }) {
        return "Not enough free space for this backup. Free up space and try again.".into();
    }
    format!("{error:#}")
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;

    #[test]
    fn cancelled_pickers_cannot_replace_the_next_backup_or_restore_a_dismissed_selection() {
        let mut selection = Selection::default();
        let cancelled = selection.revision;
        selection.take();
        let current = selection.revision;
        assert!(selection.set(current, "backup-b".into()));
        assert!(!selection.set(cancelled, "backup-a".into()));
        assert_eq!(selection.selected().as_deref(), Some(Path::new("backup-b")));
        selection.take();
        assert!(!selection.set(current, "backup-b".into()));
        assert!(selection.selected().is_none());
    }

    #[test]
    fn only_a_nonempty_file_can_be_selected() {
        let dir = tempfile::tempdir().unwrap();
        let archive = dir.path().join("archive");
        assert!(validate(dir.path()).is_err());
        assert!(validate(&archive).is_err());
        std::fs::write(&archive, []).unwrap();
        assert!(validate(&archive).is_err());
        std::fs::write(&archive, b"encrypted").unwrap();
        validate(&archive).unwrap();
    }

    #[test]
    fn full_disks_do_not_mask_authentication_errors() {
        for error in [
            anyhow::Error::from(std::io::Error::from(ErrorKind::StorageFull)).context("archive"),
            anyhow::Error::from(std::io::Error::from(ErrorKind::QuotaExceeded)),
            anyhow::anyhow!("database or disk is full"),
        ] {
            assert!(report(error).contains("Not enough free space"));
        }
        assert_eq!(
            report(anyhow::anyhow!("Invalid recovery key")),
            "Invalid recovery key"
        );
    }
}

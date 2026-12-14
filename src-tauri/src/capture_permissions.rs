//! Short-lived grants for capture initiated from the trusted main webview.
use std::sync::OnceLock;
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};
use uuid::Uuid;

struct Grant {
    room: Uuid,
    media: Uuid,
    lease: Uuid,
    token: Uuid,
    prepared: Instant,
}

#[derive(Default)]
pub struct CapturePermissions(Mutex<HashMap<String, Grant>>);

impl CapturePermissions {
    pub fn prepare(
        &self,
        kind: &str,
        room: Uuid,
        media: Uuid,
        lease: Uuid,
    ) -> Result<Uuid, String> {
        if !matches!(kind, "camera" | "screen") {
            return Err("Invalid capture source".into());
        }
        let token = Uuid::new_v4();
        self.0.lock().unwrap().insert(
            kind.into(),
            Grant {
                room,
                media,
                lease,
                token,
                prepared: Instant::now(),
            },
        );
        Ok(token)
    }

    pub fn release(&self, token: Uuid) {
        self.0
            .lock()
            .unwrap()
            .retain(|_, grant| grant.token != token);
    }

    pub fn consume(&self, kind: &str, active: impl FnOnce(Uuid, Uuid, Uuid) -> bool) -> bool {
        let grant = self.0.lock().unwrap().remove(kind);
        grant.is_some_and(|grant| {
            grant.prepared.elapsed() < Duration::from_secs(300)
                && active(grant.room, grant.media, grant.lease)
        })
    }

    pub fn clear(&self) {
        self.0.lock().unwrap().clear();
    }

    #[cfg(any(desktop, test))]
    pub fn prepared_screen(&self, room: Uuid, media: Uuid, lease: Uuid) -> bool {
        self.0.lock().unwrap().get("screen").is_some_and(|grant| {
            (grant.room, grant.media, grant.lease) == (room, media, lease)
                && grant.prepared.elapsed() < Duration::from_secs(300)
        })
    }
}

#[test]
fn closing_old_settings_does_not_revoke_a_fresh_preview() {
    let grants = CapturePermissions::default();
    let (room, media, lease) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
    let previous = grants.prepare("screen", room, media, lease).unwrap();
    let current = grants.prepare("screen", room, media, lease).unwrap();
    grants.release(previous);
    assert!(grants.prepared_screen(room, media, lease));
    grants.release(current);
    assert!(!grants.prepared_screen(room, media, lease));
}

#[test]
fn listing_previews_retains_only_the_matching_unconsumed_grant() {
    let grants = CapturePermissions::default();
    let (room, media, lease) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
    grants.prepare("screen", room, media, lease).unwrap();
    assert!(grants.prepared_screen(room, media, lease));
    assert!(!grants.prepared_screen(room, media, Uuid::new_v4()));
    assert!(grants.consume("screen", |r, m, l| (r, m, l) == (room, media, lease)));
    assert!(!grants.prepared_screen(room, media, lease));
}

static DEV_ORIGIN: OnceLock<tauri::Url> = OnceLock::new();

pub fn configure_dev_origin(url: Option<&tauri::Url>) {
    // The CLI serves frontendDist over HTTP in development. Packaged builds
    // must continue to accept only the application protocol.
    if tauri::is_dev() {
        if let Some(url) = url {
            let _ = DEV_ORIGIN.set(url.clone());
        }
    }
}

fn trusted_dev_url(url: &tauri::Url, configured: &tauri::Url) -> bool {
    url.scheme() == "http"
        && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
        && url.username().is_empty()
        && url.password().is_none()
        && url.origin() == configured.origin()
}

pub fn trusted_url(url: &tauri::Url) -> bool {
    matches!(
        (url.scheme(), url.host_str()),
        ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
    ) || (tauri::is_dev()
        && DEV_ORIGIN
            .get()
            .is_some_and(|configured| trusted_dev_url(url, configured)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn development_origin_is_exact_and_loopback_only() {
        let configured = "http://localhost:1430/".parse().unwrap();
        assert!(trusted_dev_url(
            &"http://localhost:1430/viewer.html".parse().unwrap(),
            &configured
        ));
        for untrusted in [
            "http://localhost:1431/",
            "http://127.0.0.1:1430/",
            "https://localhost:1430/",
            "http://localhost.evil:1430/",
            "http://user@localhost:1430/",
        ] {
            assert!(!trusted_dev_url(&untrusted.parse().unwrap(), &configured));
        }
        let remote = "http://example.com:1430/".parse().unwrap();
        assert!(!trusted_dev_url(&remote, &remote));
        let custom_port = "http://127.0.0.1:1450/".parse().unwrap();
        assert!(trusted_dev_url(&custom_port, &custom_port));
    }
    #[test]
    fn grants_are_single_use_source_specific_and_bound_to_active_session() {
        let grants = CapturePermissions::default();
        let room = Uuid::new_v4();
        let media = Uuid::new_v4();
        let lease = Uuid::new_v4();
        grants.prepare("camera", room, media, lease).unwrap();
        assert!(!grants.consume("screen", |_, _, _| true));
        assert!(grants.consume("camera", |r, m, l| r == room && m == media && l == lease));
        assert!(!grants.consume("camera", |_, _, _| true));
        grants.prepare("screen", room, media, lease).unwrap();
        assert!(!grants.consume("screen", |_, _, _| false));
        grants.prepare("screen", room, media, lease).unwrap();
        grants.clear();
        assert!(!grants.consume("screen", |_, _, _| true));
        assert!(grants.prepare("microphone", room, media, lease).is_err());
    }
    #[test]
    fn remote_and_lookalike_origins_are_rejected() {
        for url in [
            "https://example.com",
            "http://tauri.localhost.evil",
            "file:///tmp/index.html",
        ] {
            assert!(!trusted_url(&url.parse().unwrap()));
        }
        assert!(trusted_url(&"http://tauri.localhost/".parse().unwrap()));
        assert!(trusted_url(&"tauri://localhost/".parse().unwrap()));
    }
}

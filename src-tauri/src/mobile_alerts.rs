//! Keep the mobile alert baseline in memory for exactly one unlocked account.
//! Presence updates also emit FriendsChanged, including when a contact retries.
use super::{ChatNode, Settings};
use std::collections::HashSet;
#[cfg(any(target_os = "android", test))]
use uuid::Uuid;

#[cfg(target_os = "android")]
pub(super) fn call_sessions(snapshot: &super::Snapshot) -> (Option<Uuid>, Option<Uuid>) {
    call_leases(
        snapshot
            .call
            .as_ref()
            .map(|call| (call.status.as_str(), call.id)),
        snapshot.voice_session.filter(|_| snapshot.voice),
    )
}

// Only an explicit call, acceptance or voice join can own a microphone
// service. An outgoing call may be accepted while the caller is backgrounded.
#[cfg(any(target_os = "android", test))]
fn call_leases(call: Option<(&str, Uuid)>, group: Option<Uuid>) -> (Option<Uuid>, Option<Uuid>) {
    match call {
        Some(("incoming", id)) => (Some(id), None),
        Some(("outgoing" | "connecting" | "active", id)) => (None, Some(id)),
        Some(_) => (None, None),
        None => (None, group),
    }
}

pub(super) struct FriendRequests(Option<HashSet<String>>);

impl FriendRequests {
    fn incoming(node: &ChatNode) -> Option<HashSet<String>> {
        Some(
            node.friends()
                .ok()?
                .into_iter()
                .filter(|friend| friend.status == "incoming")
                .map(|friend| friend.peer)
                .collect(),
        )
    }

    pub(super) fn new(node: &ChatNode) -> Self {
        Self(Self::incoming(node))
    }

    pub(super) fn update(&mut self, node: &ChatNode) -> bool {
        let Some(current) = Self::incoming(node) else {
            return false;
        };
        self.changed(current, &node.settings())
    }

    fn changed(&mut self, current: HashSet<String>, settings: &Settings) -> bool {
        // Consume muted events too. Re-enabling notifications or leaving
        // quiet hours should not generate an alert for an old request.
        let added = self
            .0
            .as_ref()
            .is_some_and(|prior| !current.is_subset(prior));
        self.0 = Some(current);
        added
            && settings.desktop_notifications
            && settings.availability != "busy"
            && !settings.workspace.quiet_now()
    }
}

#[test]
fn background_microphone_is_never_requested_for_an_invitation() {
    let id = Uuid::new_v4();
    assert_eq!(call_leases(None, None), (None, None));
    assert_eq!(call_leases(Some(("incoming", id)), None), (Some(id), None));
    assert_eq!(call_leases(Some(("expired", id)), None), (None, None));
    for status in ["outgoing", "connecting", "active"] {
        assert_eq!(call_leases(Some((status, id)), None), (None, Some(id)));
    }
    assert_eq!(call_leases(None, Some(id)), (None, Some(id)));
}

// A banner may be visible on a shared display. Never persist this override.
pub(super) fn alert_settings(mut settings: Settings, sharing_screen: bool) -> Settings {
    settings.hide_notification_identity |= sharing_screen;
    settings
}

#[test]
fn alerts_hide_identity_only_while_screen_is_shared() {
    let mut prefs = Settings::default();
    prefs.notification_previews = true;
    prefs.hide_notification_identity = false;
    let shared = alert_settings(prefs.clone(), true);
    let alert = ochat_core::notifications::desktop_message(
        &shared,
        Uuid::new_v4(),
        "sender",
        "room",
        "secret",
        false,
        false,
    );
    assert_eq!(alert, ("Ochat".into(), "New message".into()));
    assert!(!alert_settings(prefs, false).hide_notification_identity);
    assert!(alert_settings(shared, false).hide_notification_identity);
}

#[test]
fn friends_alert_on_arrival_once_per_pending_request() {
    let mut settings = Settings::default();
    let requests = |ids: &[&str]| ids.iter().map(|id| id.to_string()).collect::<HashSet<_>>();
    let mut gate = FriendRequests(None);
    assert!(!gate.changed(requests(&["a"]), &settings));
    assert!(gate.changed(requests(&["a", "b"]), &settings));
    assert!(!gate.changed(requests(&["b", "a"]), &settings));
    assert!(!gate.changed(requests(&["b"]), &settings));
    assert!(gate.changed(requests(&["a"]), &settings));
    settings.availability = "busy".into();
    assert!(!gate.changed(requests(&["a", "b"]), &settings));
    settings.availability = "available".into();
    assert!(!gate.changed(requests(&["b"]), &settings));
    settings.desktop_notifications = false;
    assert!(!gate.changed(requests(&["c"]), &settings));
    settings.desktop_notifications = true;
    assert!(!gate.changed(requests(&["c"]), &settings));
}

//! Local alerts originate in the native P2P event bridge. No message content
//! comes from the WebView, and no alert requires a device token or server.
use super::{ChatNode, Event, Settings, locale, mobile_alerts::FriendRequests};
#[cfg(target_os = "ios")]
use super::{DesktopState, Reply};
use ochat_core::notifications::{desktop_message, room_allows, room_ringtone, room_sound};
use std::ffi::c_void;
use tokio::sync::oneshot;
use uuid::Uuid;

unsafe extern "C" {
    fn ochat_alerts_begin(token: *const u8, enabled: bool);
    fn ochat_alerts_clear(end: bool);
    fn ochat_alert(
        token: *const u8,
        id: *const u8,
        call: bool,
        title: *const u8,
        title_len: usize,
        body: *const u8,
        body_len: usize,
        sound: bool,
    );
    fn ochat_alert_test(
        token: *const u8,
        french: bool,
        context: *mut c_void,
        done: extern "C" fn(*mut c_void, i32),
    );
}

pub(super) fn begin(settings: &Settings) -> Uuid {
    let token = Uuid::new_v4();
    let enabled = settings.desktop_notifications;
    #[cfg(target_abi = "sim")]
    let enabled = enabled && std::env::var("OCHAT_SIMULATOR_QA").as_deref() != Ok("1");
    // SAFETY: the Objective-C side copies the UUID before returning.
    unsafe { ochat_alerts_begin(token.as_bytes().as_ptr(), enabled) };
    token
}

pub(super) fn clear(end: bool) {
    // SAFETY: only schedules work on the main queue.
    unsafe { ochat_alerts_clear(end) };
}

fn post(token: Uuid, id: Option<Uuid>, call: bool, title: &str, body: &str, sound: bool) {
    let id = id
        .as_ref()
        .map_or(std::ptr::null(), |value| value.as_bytes().as_ptr());
    // SAFETY: all bytes are copied synchronously. A null ID cancels the call.
    unsafe {
        ochat_alert(
            token.as_bytes().as_ptr(),
            id,
            call,
            title.as_ptr(),
            title.len(),
            body.as_ptr(),
            body.len(),
            sound,
        )
    };
}

fn allowed(settings: &Settings, room: Uuid, direct: bool, mentioned: bool) -> bool {
    settings.desktop_notifications
        && settings.availability != "busy"
        && room_allows(settings, room, direct, mentioned, false)
}

#[derive(Default)]
pub(super) struct Alerts {
    ringing: Option<Uuid>,
}
impl Alerts {
    pub(super) fn refresh(&mut self, node: &ChatNode, token: Uuid) {
        let settings = node.settings();
        let incoming = node.snapshots().into_iter().find_map(|s| {
            let call = s.call?;
            let room = s.room?.id;
            (call.status == "incoming" && allowed(&settings, room, true, false))
                .then_some((call.id, room))
        });
        let id = incoming.map(|(id, _)| id);
        if id == self.ringing {
            return;
        }
        self.ringing = id;
        let sound = incoming
            .is_some_and(|(_, room)| settings.sound_volume > 0.0 && room_ringtone(&settings, room));
        let body = locale::text(
            locale::french(&settings),
            "Incoming voice call",
            "Appel vocal entrant",
        );
        post(token, id, true, "Ochat", body, sound);
    }

    pub(super) fn event(
        &mut self,
        node: &ChatNode,
        effects: &super::Effects,
        token: Uuid,
        requests: &mut FriendRequests,
        event: &Event,
    ) {
        let (room, channel, peer, name, text, mentioned) = match event {
            Event::FriendsChanged => {
                if requests.update(node) {
                    let settings = node.settings();
                    let body = locale::text(
                        locale::french(&settings),
                        "New friend request",
                        "Nouvelle demande d’ami",
                    );
                    post(
                        token,
                        Some(Uuid::new_v4()),
                        false,
                        "Ochat",
                        body,
                        settings.message_sound && settings.sound_volume > 0.0,
                    );
                }
                return;
            }
            Event::RoomState { snapshot } if snapshot.call.is_some() || self.ringing.is_some() => {
                self.refresh(node, token);
                return;
            }
            Event::CallEnded { .. } | Event::RoomDeleted { .. } | Event::RoomForgotten { .. } => {
                self.refresh(node, token);
                return;
            }
            Event::Message {
                room,
                channel,
                peer,
                name,
                text,
                mentions,
                ..
            } => (
                *room,
                *channel,
                peer,
                name,
                Some(text.as_str()),
                mentions.iter().any(|m| m.peer == node.id()),
            ),
            Event::FileOffered {
                room,
                peer,
                name,
                offer,
                outgoing: false,
                ..
            } => (*room, offer.channel, peer, name, None, false),
            _ => return,
        };
        if *peer == node.id() {
            return;
        }
        let settings = effects.alert_settings(node.settings().for_channel(room, channel));
        let Some(conversation) = node
            .snapshots()
            .into_iter()
            .filter_map(|s| s.room)
            .find(|r| r.id == room)
        else {
            return;
        };
        let direct = conversation.capacity == 2;
        if !allowed(&settings, room, direct, mentioned) {
            return;
        }
        let french = locale::french(&settings);
        let (title, body) = desktop_message(
            &settings,
            room,
            name,
            &conversation.name,
            text.unwrap_or_else(|| locale::text(french, "Attachment", "Pièce jointe")),
            mentioned,
            french,
        );
        let sound = settings.sound_volume > 0.0 && room_sound(&settings, room, direct, mentioned);
        post(token, Some(Uuid::new_v4()), false, &title, &body, sound);
    }
}

extern "C" fn test_finished(context: *mut c_void, result: i32) {
    // SAFETY: one allocation per request, consumed once on all native paths.
    let tx = unsafe { Box::from_raw(context.cast::<oneshot::Sender<i32>>()) };
    let _ = tx.send(result);
}

#[cfg(target_os = "ios")]
#[tauri::command]
pub(super) async fn test_notification(
    state: tauri::State<'_, DesktopState>,
) -> Reply<&'static str> {
    let (token, french) = {
        let current = state.session.lock().await;
        let session = current.as_ref().ok_or("Unlock your account first")?;
        (
            session.notification_session,
            locale::french(&session.node.settings()),
        )
    };
    let (tx, rx) = oneshot::channel::<i32>();
    // SAFETY: native retains only the owned sender and invokes the callback once.
    unsafe {
        ochat_alert_test(
            token.as_bytes().as_ptr(),
            french,
            Box::into_raw(Box::new(tx)).cast(),
            test_finished,
        )
    };
    match rx.await {
        Ok(1) => Ok("requested"),
        Ok(0) => Ok("denied"),
        _ => Ok("failed"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn phone_alerts_honor_direct_mentions_snooze_and_busy() {
        let mut settings = Settings::default();
        let room = Uuid::new_v4();
        assert!(allowed(&settings, room, true, false));
        assert!(allowed(&settings, room, false, true));
        assert!(!allowed(&settings, room, false, false));
        settings.availability = "busy".into();
        assert!(!allowed(&settings, room, true, true));
        settings.availability = "online".into();
        settings
            .room_notifications
            .entry(room)
            .or_default()
            .snoozed_until = Some(u64::MAX);
        assert!(!allowed(&settings, room, true, true));
        settings.desktop_notifications = false;
        assert!(!allowed(&settings, Uuid::new_v4(), true, false));
    }
}

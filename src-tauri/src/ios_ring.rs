//! Foreground ringing lives exactly as long as the account's event bridge.
//! A new snapshot of another room must not silence an incoming direct call.
use super::{ChatNode, Event, Reply, error};
use std::sync::Weak;
use uuid::Uuid;

unsafe extern "C" {
    fn ochat_ring_start(id: *const u8, pcm: *const u8, len: usize, volume: f32);
    fn ochat_ring_stop(id: *const u8);
}

pub(super) struct Ringer {
    app: tauri::AppHandle,
    node: Weak<ChatNode>,
    current: Option<Uuid>,
}

impl Ringer {
    pub(super) fn new(app: tauri::AppHandle, node: Weak<ChatNode>) -> Self {
        Self {
            app,
            node,
            current: None,
        }
    }

    pub(super) fn event(&mut self, event: &Event) {
        match event {
            Event::RoomState { snapshot } if snapshot.call.is_some() || self.current.is_some() => {}
            Event::CallEnded { .. } | Event::RoomDeleted { .. } | Event::RoomForgotten { .. } => {}
            _ => return,
        }
        self.refresh();
    }

    pub(super) fn refresh(&mut self) {
        let Some(node) = self.node.upgrade() else {
            self.stop();
            return;
        };
        // Reconcile against current state. An invite queued before a hangup
        // must never start playback after the conversation has ended.
        let incoming = node.snapshots().into_iter().find_map(|s| {
            let call = s.call?;
            (call.status == "incoming").then_some((s.room?.id, call.id))
        });
        let Some((room, id)) = incoming else {
            self.stop();
            return;
        };
        if self.current == Some(id) {
            return;
        }
        self.stop();
        let settings = node.settings();
        if settings.sound_volume > 0.0 && ochat_core::notifications::room_ringtone(&settings, room)
        {
            self.current = Some(id);
            let volume = settings.sound_volume;
            let _ = self.app.run_on_main_thread(move || {
                let pcm = include_bytes!("../../crates/ochat-core/assets/ring.pcm");
                // SAFETY: UIKit runs on the main queue. Both buffers are
                // copied into native objects before this call returns.
                unsafe { ochat_ring_start(id.as_bytes().as_ptr(), pcm.as_ptr(), pcm.len(), volume) }
            });
        }
    }

    fn stop(&mut self) {
        if let Some(id) = self.current.take() {
            let _ = self.app.run_on_main_thread(move || stop(id));
        }
    }
}

impl Drop for Ringer {
    fn drop(&mut self) {
        self.stop();
    }
}

fn stop(id: Uuid) {
    // SAFETY: UUID bytes are borrowed synchronously on the main queue.
    unsafe { ochat_ring_stop(id.as_bytes().as_ptr()) }
}

// Stop the output-only session before a permission prompt or the switch to
// duplex audio. A later CallEnded for this id cannot stop another call.
pub(super) async fn silence(app: &tauri::AppHandle, id: Uuid) -> Reply<()> {
    let (done, wait) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        stop(id);
        let _ = done.send(());
    })
    .map_err(error)?;
    wait.await.map_err(error)
}

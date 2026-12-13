//! An active offer is a capability of the current connection. A history card
//! survives disconnection, but cannot by itself authorize a download or refusal.
use super::*;

impl ChatNode {
    // Older versions saved decisions separately. A remote acceptance alone
    // says nothing about whether the full payload was verified on this device.
    fn previous_outcome(&self, room: Uuid, peer: &str, id: Uuid) -> Result<Option<&'static str>> {
        let Some(vault) = &self.vault else {
            return Ok(None);
        };
        if vault
            .get::<HistoryEntry>(&format!("file_decisions/{room}/{id}/{}", self.id()))?
            .is_some_and(|e| e.event["accepted"] == false)
        {
            return Ok(Some("declined"));
        }
        if vault
            .get::<serde_json::Value>(&format!("received_media/{room}/{id}/{peer}"))?
            .is_some()
            || vault
                .get::<serde_json::Value>(&format!("desktop_transfer/{room}/{id}/{peer}"))?
                .is_some_and(|r| r["status"] == "received" && r["outgoing"] == false)
        {
            return Ok(Some("received"));
        }
        Ok(None)
    }

    pub(super) fn project_offer(&self, entry: &mut HistoryEntry) -> Result<()> {
        if entry.event["type"] == "file_offered"
            && entry.event["outgoing"] == false
            && entry.event["resolved"].is_null()
            && entry.event["deleted"] != true
        {
            let cursor = entry.cursor()?;
            if let Some(outcome) = self.previous_outcome(entry.room, &cursor.peer, cursor.id)? {
                entry.event["resolved"] = serde_json::json!(outcome);
            }
        }
        Ok(())
    }

    fn offer_record(&self, key: &str) -> Result<Option<HistoryEntry>> {
        if let Some(vault) = &self.vault {
            vault.get(key)
        } else {
            Ok(self.tools.lock().unwrap().messages.get(key).cloned())
        }
    }

    fn put_offer_record(&self, key: String, entry: HistoryEntry) -> Result<()> {
        if let Some(vault) = &self.vault {
            vault.put(&key, &entry)?;
        } else {
            self.tools.lock().unwrap().messages.insert(key, entry);
        }
        Ok(())
    }

    pub(super) fn register_offer(
        &self,
        room: Uuid,
        peer: &str,
        name: String,
        offer: FileOffer,
    ) -> Result<()> {
        let _guard = self.tool_room_guard(room)?;
        if self.attachment_deleted(room, peer, offer.id)? || self.channel_deleted(offer.channel) {
            return Ok(());
        }
        let key = format!("history/{room}/{peer}/{}", offer.id);
        let saved = self.offer_record(&key)?;
        if let Some(entry) = &saved {
            if entry.event["deleted"] == true || !entry.event["resolved"].is_null() {
                return Ok(());
            }
            ensure!(
                entry.event["type"] == "file_offered"
                    && entry.event["outgoing"] == false
                    && serde_json::from_value::<FileOffer>(entry.event["offer"].clone())? == offer,
                "File offer changed"
            );
        }
        if self.previous_outcome(room, peer, offer.id)?.is_some()
            || self.received.lock().unwrap().len() >= 64
        {
            return Ok(());
        }
        let timestamp = saved.as_ref().map_or_else(now, |entry| entry.timestamp);
        let event = Event::FileOffered {
            room,
            timestamp,
            peer: peer.into(),
            name,
            offer: offer.clone(),
            outgoing: false,
        };
        // Store first so even a decision made immediately after the notification
        // has a record to close. Re-announcements retain their original timestamp.
        if saved.is_none() {
            self.put_offer_record(
                key,
                HistoryEntry {
                    room,
                    timestamp,
                    event: serde_json::to_value(&event)?,
                },
            )?;
            if let Some(vault) = &self.vault {
                let _ = friend_activity::record(vault, room, timestamp);
            }
        }
        self.received
            .lock()
            .unwrap()
            .insert((peer.into(), offer.id), offer);
        if saved.is_none() {
            let _ = self.events.send(event);
        }
        Ok(())
    }

    pub(super) fn resolve_offer(
        &self,
        room: Uuid,
        peer: &str,
        offer: &FileOffer,
        outcome: &str,
    ) -> Result<()> {
        let _guard = self.tool_room_guard(room)?;
        ensure!(
            !self.attachment_deleted(room, peer, offer.id)?,
            "This message was deleted"
        );
        let key = format!("history/{room}/{peer}/{}", offer.id);
        let mut entry = self
            .offer_record(&key)?
            .context("This file is no longer available")?;
        ensure!(
            entry.event["type"] == "file_offered"
                && entry.event["outgoing"] == false
                && entry.event["resolved"].is_null()
                && serde_json::from_value::<FileOffer>(entry.event["offer"].clone())? == *offer,
            "This offer is no longer active"
        );
        entry.event["resolved"] = serde_json::json!(outcome);
        self.put_offer_record(key, entry)?;
        self.received
            .lock()
            .unwrap()
            .remove(&(peer.into(), offer.id));
        Ok(())
    }
}

//! An unlocked-session index. Only timeline coordinates are cached, never message bodies.
//! The database mutex is always acquired before history_index, including on invalidation.
use super::*;
use crate::{
    conversations::{HistoryCursor, HistoryPageRequest, ReadMarker},
    message_tools::Delivery,
    network::HistoryEntry,
};
use std::collections::{BTreeMap, HashMap};
use std::ops::Bound::{Excluded, Unbounded};

#[cfg(test)]
#[test]
fn date_navigation_obeys_channel_deletion_and_midnight_boundaries() {
    let temp = tempfile::tempdir().unwrap();
    let (vault, _) = Vault::create(temp.path(), "Calendar", "temporary test account").unwrap();
    let peer = vault.identity().public().to_string();
    let (room, a, b) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
    let insert = |timestamp, channel, deleted| {
        let id = Uuid::new_v4();
        let entry = HistoryEntry {
            room,
            timestamp,
            event: serde_json::json!({"type":"message","peer":peer,"id":id,"channel":channel,"deleted":deleted}),
        };
        vault
            .put(&format!("history/{room}/{peer}/{id}"), &entry)
            .unwrap();
        id
    };
    insert(99, a, false);
    insert(100, a, true);
    let first = insert(100, b, false);
    let second = insert(199, a, false);
    let next = insert(200, a, false);
    let find = |channel, start, end| {
        vault
            .history_on_date(room, channel, start, end)
            .unwrap()
            .map(|r| r.id)
    };
    assert_eq!(find(None, 100, 200), Some(first));
    assert_eq!(find(Some(a), 100, 200), Some(second));
    assert_eq!(find(Some(a), 100, 199), None);
    assert_eq!(find(Some(a), 200, 201), Some(next));
    assert!(vault.history_on_date(room, None, 200, 100).is_err());
}

#[cfg(test)]
#[test]
fn pending_limit_survives_reopen_and_releases_a_slot_after_cancellation() {
    let temp = tempfile::tempdir().unwrap();
    let password = "temporary test account";
    let (vault, _) = Vault::create(temp.path(), "Sender", password).unwrap();
    let room = Uuid::new_v4();
    let peer = vault.identity().public().to_string();
    let delivery = |n| Delivery {
        room,
        message: Uuid::from_u128(n),
        queued: true,
        expected: vec!["offline".to_owned()],
        ..Default::default()
    };
    {
        let mut db = vault.db.lock().unwrap();
        let tx = db.transaction().unwrap();
        for n in 1..=1000 {
            let d = delivery(n);
            vault
                .put_in(&tx, &format!("delivery/{room}/{}", d.message), &d)
                .unwrap();
        }
        tx.commit().unwrap();
    }
    drop(vault);
    let vault = Vault::unlock(temp.path(), password).unwrap();
    let next = delivery(1001);
    let entry = HistoryEntry {
        room,
        timestamp: 1001,
        event: serde_json::json!({"type":"message", "peer":peer, "id":next.message, "room":room, "text":"after a slot frees up"}),
    };
    assert!(
        vault
            .queue_message(&entry, &next)
            .unwrap_err()
            .to_string()
            .contains("1,000 pending")
    );
    assert!(
        vault
            .timeline_page(room, None, &Default::default())
            .unwrap()
            .entries
            .is_empty()
    );
    let mut cancelled = delivery(1);
    cancelled.cancelled = true;
    cancelled.queued = false;
    vault
        .put(
            &format!("delivery/{room}/{}", cancelled.message),
            &cancelled,
        )
        .unwrap();
    vault.queue_message(&entry, &next).unwrap();
    let queue = vault.pending_deliveries(room).unwrap();
    assert_eq!(queue.len(), 1000);
    assert!(queue.iter().all(|d| d.message != cancelled.message));
    assert!(queue.iter().any(|d| d.message == next.message));
    assert_eq!(
        vault
            .timeline_page(room, None, &Default::default())
            .unwrap()
            .entries
            .len(),
        1
    );
}

#[derive(Default)]
pub(super) struct HistoryIndex {
    rooms: HashMap<Uuid, BTreeMap<HistoryCursor, Meta>>,
    pending: HashMap<Uuid, std::collections::BTreeSet<Uuid>>,
    // Only the hash-based reference and row key, never the message body.
    images: HashMap<String, String>,
}

struct Meta {
    channel: Uuid,
    unread_candidate: bool,
}

impl HistoryIndex {
    // Older backups may contain unrelated keys under history/. Only canonical
    // timeline rows can be addressed, and a bad row must not hide other rooms.
    pub(super) fn observe(&mut self, object: &Object) {
        if object.key.starts_with("history/") {
            if let Some(image) = vault_blobs::image_reference(object) {
                self.images.insert(object.key.clone(), image);
            } else {
                self.images.remove(&object.key);
            }
        }
        let _ = self.insert(object);
    }

    fn insert(&mut self, object: &Object) -> Result<()> {
        if object.key.starts_with("delivery/") {
            let d: Delivery = serde_json::from_value(object.value.clone())?;
            ensure!(
                object.key == format!("delivery/{}/{}", d.room, d.message),
                "Invalid delivery identity"
            );
            let pending = self.pending.entry(d.room).or_default();
            if d.status(0) == "pending" {
                pending.insert(d.message);
            } else {
                pending.remove(&d.message);
            }
            return Ok(());
        }
        if !object.key.starts_with("history/") {
            return Ok(());
        }
        let entry: HistoryEntry = serde_json::from_value(object.value.clone())?;
        let cursor = entry.cursor()?;
        ensure!(
            cursor.key(entry.room) == object.key,
            "Invalid timeline identity"
        );
        self.rooms.entry(entry.room).or_default().insert(
            cursor,
            Meta {
                channel: entry.text_scope(),
                unread_candidate: entry.event["type"] == "message"
                    && entry.event["deleted"] != true,
            },
        );
        Ok(())
    }
}

impl Vault {
    pub(super) fn has_image_reference(&self, db: &Connection, key: &str) -> Result<bool> {
        self.with_history_index(db, |index| Ok(index.images.values().any(|v| v == key)))
    }

    fn with_history_index<T>(
        &self,
        db: &Connection,
        apply: impl FnOnce(&HistoryIndex) -> Result<T>,
    ) -> Result<T> {
        let mut cache = self.history_index.lock().unwrap();
        if cache.is_none() {
            let mut index = HistoryIndex::default();
            self.visit_in(db, |object| {
                index.observe(&object);
                Ok(())
            })?;
            *cache = Some(index);
        }
        apply(cache.as_ref().unwrap())
    }

    pub(super) fn note_history_write(&self, db: &Connection, object: &Object) {
        if !object.key.starts_with("history/") && !object.key.starts_with("delivery/") {
            return;
        }
        let mut cache = self.history_index.lock().unwrap();
        // History timestamps and authors are immutable, including on edits.
        // Never install uncommitted rows or partial metadata in the index.
        if let Some(index) = cache.as_mut() {
            if !db.is_autocommit() {
                *cache = None;
            } else {
                index.observe(object);
            }
        }
    }

    pub(super) fn note_history_delete(&self, key: &str) {
        if key.starts_with("history/") || key.starts_with("delivery/") {
            *self.history_index.lock().unwrap() = None;
        }
    }

    // Keep the queue bound, durable history and replay state consistent even
    // if two sends race, the disk fills up or the transaction cannot commit.
    pub(crate) fn queue_message(&self, entry: &HistoryEntry, delivery: &Delivery) -> Result<()> {
        let room = entry.room;
        let cursor = entry.cursor()?;
        ensure!(
            delivery.room == room && cursor.id == delivery.message,
            "Invalid outgoing delivery"
        );
        let mut db = self.db.lock().unwrap();
        self.with_history_index(&db, |index| {
            ensure!(
                index.pending.get(&room).is_none_or(|ids| ids.len() < 1000),
                "There are 1,000 pending messages. Cancel or deliver some before sending more"
            );
            Ok(())
        })?;
        let tx = db.transaction()?;
        let row = self.write_object_in(&tx, &cursor.key(room), entry)?;
        let queued =
            self.write_object_in(&tx, &format!("delivery/{room}/{}", cursor.id), delivery)?;
        tx.commit()?;
        self.note_history_write(&db, &row);
        self.note_history_write(&db, &queued);
        Ok(())
    }

    pub(crate) fn pending_deliveries(&self, room: Uuid) -> Result<Vec<Delivery>> {
        let db = self.db.lock().unwrap();
        self.with_history_index(&db, |index| {
            let mut rows = Vec::new();
            for id in index.pending.get(&room).into_iter().flatten() {
                if let Some(value) = self.get_in(&db, &format!("delivery/{room}/{id}"))? {
                    rows.push(value);
                }
            }
            Ok(rows)
        })
    }

    pub(crate) fn timeline_unread(
        &self,
        room: Option<Uuid>,
        own: &str,
        markers: &HashMap<Uuid, ReadMarker>,
    ) -> Result<HashMap<Uuid, usize>> {
        let db = self.db.lock().unwrap();
        self.with_history_index(&db, |index| {
            let mut counts = HashMap::new();
            for (id, rows) in &index.rooms {
                if room.is_some_and(|room| room != *id) {
                    continue;
                }
                for (cursor, meta) in rows {
                    if meta.unread_candidate
                        && cursor.peer != own
                        && !markers
                            .get(&meta.channel)
                            .or_else(|| markers.get(id))
                            .is_some_and(|m| m.covers(cursor.timestamp, cursor.id))
                    {
                        *counts
                            .entry(if room.is_some() { meta.channel } else { *id })
                            .or_default() += 1;
                    }
                }
            }
            Ok(counts)
        })
    }

    // Local midnight boundaries come from the client (days can span DST transitions).
    pub(crate) fn history_on_date(
        &self,
        room: Uuid,
        channel: Option<Uuid>,
        start: u64,
        end: u64,
    ) -> Result<Option<crate::conversations::MessageRef>> {
        use crate::conversations::MessageRef;
        ensure!(start < end, "Invalid date interval");
        let boundary = |timestamp| HistoryCursor {
            timestamp,
            peer: String::new(),
            id: Uuid::nil(),
            notice: false,
        };
        let db = self.db.lock().unwrap();
        self.with_history_index(&db, |index| {
            let Some(rows) = index.rooms.get(&room) else {
                return Ok(None);
            };
            Ok(rows
                .range(boundary(start)..boundary(end))
                .find(|(_, meta)| {
                    meta.unread_candidate && channel.is_none_or(|id| id == meta.channel)
                })
                .map(|(cursor, _)| MessageRef {
                    id: cursor.id,
                    peer: cursor.peer.clone(),
                }))
        })
    }

    pub(crate) fn timeline_page(
        &self,
        room: Uuid,
        channel: Option<Uuid>,
        request: &HistoryPageRequest,
    ) -> Result<crate::conversations::HistoryPage> {
        use crate::conversations::{HISTORY_PAGE_SIZE, HistoryPage};
        let db = self.db.lock().unwrap();
        self.with_history_index(&db, |index| {
            let Some(rows) = index.rooms.get(&room) else {
                return Ok(HistoryPage::default());
            };
            let in_scope = |m: &Meta| channel.is_none_or(|id| id == m.channel);
            let mut page = HistoryPage::default();
            let target = if let Some(reference) = &request.target {
                reference.validate()?;
                let key = format!("history/{room}/{}/{}", reference.peer, reference.id);
                let Some(entry) = self.get_in::<HistoryEntry>(&db, &key)? else {
                    return Ok(page);
                };
                let cursor = entry.cursor()?;
                ensure!(
                    cursor.key(room) == key && entry.room == room,
                    "Invalid history target"
                );
                if !rows.get(&cursor).is_some_and(in_scope) {
                    return Ok(page);
                }
                Some(cursor)
            } else {
                None
            };
            let mut keys = Vec::with_capacity(HISTORY_PAGE_SIZE);
            if let Some(after) = &request.after {
                keys.extend(
                    rows.range((Excluded(after), Unbounded))
                        .filter(|(_, meta)| in_scope(meta))
                        .take(HISTORY_PAGE_SIZE)
                        .map(|(key, _)| key),
                );
            } else {
                // A targeted page contains the item plus nearby context on either side.
                let end = target
                    .as_ref()
                    .or(request.before.as_ref())
                    .map_or(Unbounded, Excluded);
                let older = if target.is_some() {
                    HISTORY_PAGE_SIZE / 2
                } else {
                    HISTORY_PAGE_SIZE
                };
                keys.extend(
                    rows.range((Unbounded, end))
                        .rev()
                        .filter(|(_, meta)| in_scope(meta))
                        .take(older)
                        .map(|(key, _)| key),
                );
                keys.reverse();
                if let Some(target) = &target {
                    let free = HISTORY_PAGE_SIZE - keys.len();
                    keys.extend(
                        rows.range(target..)
                            .filter(|(_, meta)| in_scope(meta))
                            .take(free)
                            .map(|(key, _)| key),
                    );
                }
            }
            if let (Some(first), Some(last)) = (keys.first(), keys.last()) {
                if rows.range(..*first).rev().any(|(_, meta)| in_scope(meta)) {
                    page.before = Some((*first).clone());
                }
                if rows
                    .range((Excluded(*last), Unbounded))
                    .any(|(_, meta)| in_scope(meta))
                {
                    page.after = Some((*last).clone());
                }
            }
            for cursor in keys {
                let entry = self
                    .get_in::<HistoryEntry>(&db, &cursor.key(room))?
                    .context("History changed, reopen this conversation")?;
                ensure!(
                    entry.room == room
                        && entry.cursor()? == *cursor
                        && channel.is_none_or(|c| entry.text_scope() == c),
                    "History changed, reopen this conversation"
                );
                page.entries.push(entry);
            }
            Ok(page)
        })
    }
}

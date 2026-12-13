//! Manual measurements on temporary encrypted profiles.
//! Run with: cargo test -p ochat-core --lib encrypted_history_benchmark -- --ignored --nocapture
//! Compares the two current storage paths, without network, message projection or UI.
//! Cold means an empty in-process index. The OS disk cache is deliberately untouched.

use super::*;
use crate::{
    conversations::{HISTORY_PAGE_SIZE, HistoryCursor, HistoryPageRequest},
    network::{HistoryEntry, RoomArchive},
};
use rusqlite::StatementStatus;
use serde_json::json;
use std::time::Instant;

const PASSWORD: &str = "temporary encrypted timeline fixture";

// Keep the event shape and timestamp ties used by scripts/qa/history-pages.cjs.
// Permute the IDs so that the full read must actually sort its results.
fn seed(path: &Path, room: Uuid, channel: Uuid, size: usize) -> Result<usize> {
    let (vault, _) = Vault::create(path, "History", PASSWORD)?;
    let peer = vault.identity().public().to_string();
    let mut db = vault.db.lock().unwrap();
    let tx = db.transaction()?;
    for i in 0..size {
        let id = Uuid::from_u128((i * 31_337 % size + 1) as u128);
        let timestamp = 1_700_000_000_000u64 + (i / 3) as u64 * 1000;
        let mut text = format!("History row {i}");
        if i % 7 == 0 {
            text.push_str(&" — wrapped text".repeat(12));
        }
        let entry = HistoryEntry {
            room,
            timestamp,
            event: json!({
                "type":"message", "room":room, "channel":channel, "peer":peer,
                "id":id, "timestamp":timestamp, "name":"Maya", "text":text,
                "emojis":[], "mentions":[], "reply_to":null
            }),
        };
        vault.put_in(&tx, &format!("history/{room}/{peer}/{id}"), &entry)?;
    }
    tx.commit()?;
    let rows = db.query_row("SELECT COUNT(*) FROM objects", [], |row| {
        row.get::<_, i64>(0)
    })?;
    Ok(usize::try_from(rows)?)
}

// Read the actual SQLite execution counters outside the measured interval.
// This immutable fixture has no missing keys. Every point lookup decrypts one
// row, and each complete batched scan decrypts exactly the table's row count.
fn reads(vault: &Vault, objects: usize) -> Result<(usize, usize)> {
    let db = vault.db.lock().unwrap();
    let runs = |sql: &str| -> Result<usize> {
        Ok(db.prepare_cached(sql)?.reset_status(StatementStatus::Run) as usize)
    };
    let scans = runs("SELECT rowid,id,nonce,data FROM objects ORDER BY rowid LIMIT ?1")?;
    let tails =
        runs("SELECT rowid,id,nonce,data FROM objects WHERE rowid>?2 ORDER BY rowid LIMIT ?1")?;
    assert_eq!(tails, scans * (objects / SCAN_BATCH));
    let lookups = runs("SELECT nonce,data FROM objects WHERE id=?1")?;
    Ok((scans * objects, lookups))
}

#[test]
#[ignore = "manual encrypted history benchmark"]
fn encrypted_history_benchmark() -> Result<()> {
    for size in [500, 5_000, 50_000] {
        let temp = tempfile::tempdir()?;
        let path = temp.path().join("account");
        let room = Uuid::new_v4();
        let channel = Uuid::new_v4();
        let objects = seed(&path, room, channel, size)?;
        let start = Instant::now();
        let vault = Vault::unlock(&path, PASSWORD)?;
        let unlock = start.elapsed();
        assert!(vault.history_index.lock().unwrap().is_none());
        // A room listing at startup builds both indexes in a single pass.
        // This profile contains only messages and account metadata. The empty
        // room prefix consequently costs zero additional point lookups.
        let start = Instant::now();
        assert!(vault.list::<RoomArchive>("room/")?.is_empty());
        let indexing = start.elapsed();
        assert!(vault.history_index.lock().unwrap().is_some());
        assert_eq!(reads(&vault, objects)?, (objects, 0));
        let key_bytes: usize = vault
            .index
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .keys
            .iter()
            .map(|key| size_of::<String>() + key.len())
            .sum();
        // Lower bound for logical payloads, excluding B-tree nodes, allocator
        // overhead and spare capacity. This is not a process memory reading.
        let cursor_bytes = size
            * (size_of::<HistoryCursor>()
                + vault.identity().public().to_string().len()
                + size_of::<Uuid>()
                + size_of::<bool>());
        eprintln!(
            "size={size} unlock_ms={:.2} index_ms={:.2} index_reads={objects} keys_min_bytes={key_bytes} timeline_min_bytes={cursor_bytes}",
            unlock.as_secs_f64() * 1000.,
            indexing.as_secs_f64() * 1000.
        );

        // Measure the index once for both alternatives. Cold totals add the
        // shared unlock + index cost. Reopening does neither of these again.
        let mut tail = Vec::new();
        for (opening, modes) in [("cold", [false, true]), ("reopen", [true, false])] {
            for paged in modes {
                let start = Instant::now();
                let (entries, bytes) = if paged {
                    let page =
                        vault.timeline_page(room, Some(channel), &HistoryPageRequest::default())?;
                    let bytes = serde_json::to_vec(&page)?.len();
                    (page.entries, bytes)
                } else {
                    let mut entries = vault.list::<HistoryEntry>(&format!("history/{room}/"))?;
                    entries.sort_by(HistoryEntry::timeline_cmp);
                    let bytes = serde_json::to_vec(&entries)?.len();
                    (entries, bytes)
                };
                let load = start.elapsed();
                let expected = if paged { HISTORY_PAGE_SIZE } else { size };
                assert_eq!(entries.len(), expected);
                assert_eq!(reads(&vault, objects)?, (0, expected));
                let latest = &entries[expected - HISTORY_PAGE_SIZE..];
                if tail.is_empty() {
                    tail = serde_json::to_vec(latest)?;
                } else {
                    assert_eq!(serde_json::to_vec(latest)?, tail);
                }
                let cold = opening == "cold";
                let total = if cold { unlock + indexing + load } else { load };
                let total_reads = expected + if cold { objects } else { 0 };
                let mode = if paged { "paged" } else { "full" };
                eprintln!(
                    "size={size} {opening} {mode} query_ms={:.2} total_ms={:.2} query_reads={expected} total_reads={total_reads} json_bytes={bytes}",
                    load.as_secs_f64() * 1000.,
                    total.as_secs_f64() * 1000.
                );
            }
        }
        let latest = vault.timeline_page(room, Some(channel), &HistoryPageRequest::default())?;
        assert_eq!(reads(&vault, objects)?, (0, HISTORY_PAGE_SIZE));
        let previous = vault.timeline_page(
            room,
            Some(channel),
            &HistoryPageRequest {
                before: latest.before,
                ..Default::default()
            },
        )?;
        assert_eq!(previous.entries.len(), HISTORY_PAGE_SIZE);
        assert_eq!(reads(&vault, objects)?, (0, HISTORY_PAGE_SIZE));
        assert!(previous.entries.last().unwrap().cursor()? < latest.entries[0].cursor()?);
    }
    Ok(())
}

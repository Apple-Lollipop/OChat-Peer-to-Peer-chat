use super::*;
use crate::conversations::{HistoryCursor, HistoryPage, HistoryPageRequest};

impl HistoryEntry {
    pub(crate) fn event_id(&self) -> &str {
        self.event["id"]
            .as_str()
            .or_else(|| self.event["offer"]["id"].as_str())
            .unwrap_or_default()
    }

    pub(crate) fn channel(&self) -> Option<Uuid> {
        self.event["channel"]
            .as_str()
            .or_else(|| self.event["offer"]["channel"].as_str())
            .and_then(|id| id.parse().ok())
    }

    pub(crate) fn text_scope(&self) -> Uuid {
        self.channel().unwrap_or_else(|| {
            crate::channels::default_channel(self.room, crate::channels::ChannelKind::Text).id
        })
    }

    pub(crate) fn cursor(&self) -> Result<HistoryCursor> {
        Ok(HistoryCursor {
            timestamp: self.event["timestamp"].as_u64().unwrap_or(self.timestamp),
            peer: self.event["peer"]
                .as_str()
                .context("History event has no author")?
                .to_owned(),
            id: self.event_id().parse()?,
            notice: matches!(
                self.event["type"].as_str(),
                Some("member_joined" | "member_left")
            ),
        })
    }
}

impl ChatNode {
    /// Navigation can locate files too. Reply and edit validation still uses message().
    pub(crate) fn timeline_item(
        &self,
        room: Uuid,
        reference: &MessageRef,
    ) -> Result<Option<HistoryEntry>> {
        let mut item = match self.message(room, reference)? {
            Some(entry) => Some(entry),
            None => self.attachment_message(room, reference)?,
        };
        if let Some(entry) = &mut item {
            let group = if let Some(live) = self.snapshot().room.filter(|r| r.id == room) {
                live.capacity != 2
            } else if let Some(vault) = &self.vault {
                vault
                    .get::<RoomArchive>(&format!("room/{room}"))?
                    .is_some_and(|r| r.invitation.capacity != 2)
            } else {
                false
            };
            if group {
                entry.event["channel"] = serde_json::json!(entry.text_scope());
            }
        }
        Ok(item)
    }

    pub fn history_on_date(
        &self,
        room: Uuid,
        channel: Option<Uuid>,
        start: u64,
        end: u64,
    ) -> Result<Option<crate::conversations::MessageRef>> {
        self.vault
            .as_ref()
            .context("Unlock your account first")?
            .history_on_date(room, channel, start, end)
    }

    pub fn history_page(
        &self,
        room: Uuid,
        channel: Option<Uuid>,
        request: HistoryPageRequest,
    ) -> Result<HistoryPage> {
        ensure!(
            [
                request.before.is_some(),
                request.after.is_some(),
                request.target.is_some()
            ]
            .into_iter()
            .filter(|x| *x)
            .count()
                <= 1,
            "Choose one history position"
        );
        let vault = self.vault.as_ref().context("Unlock your account first")?;
        let mut page = vault.timeline_page(room, channel, &request)?;
        self.project_page(&mut page.entries)?;
        for entry in &page.entries {
            if entry.event["type"] == "file_offered" {
                let id = entry.cursor()?.id;
                page.decisions
                    .extend(vault.list::<HistoryEntry>(&format!("file_decisions/{room}/{id}/"))?);
            }
        }
        Ok(page)
    }
}

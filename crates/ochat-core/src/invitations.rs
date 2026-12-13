//! Presentation codes for the desktop. Wire payloads, admission proofs and
//! previously issued codes stay byte-for-byte compatible with older clients.
use crate::{
    ChatNode, Invitation, Snapshot,
    channels::{Channel, ChannelKind},
    governance::Ticket,
};
use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::Serialize;
use uuid::Uuid;

const MAX_CODE: usize = 32_000;
const PREFIX: &str = "ochat:";
const VERSION: u8 = 1;

#[derive(Serialize, PartialEq, Eq, Clone, Copy, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Room,
    Ticket,
    Contact,
}

impl Kind {
    fn tag(self) -> u8 {
        match self {
            Self::Room => b'r',
            Self::Ticket => b't',
            Self::Contact => b'c',
        }
    }
    fn prefix(self) -> &'static str {
        match self {
            Self::Room => "ochat3:",
            Self::Ticket => "ochat-invite:",
            Self::Contact => "ochat-contact2:",
        }
    }
}

/// Display hints only. In particular neither a room name nor a channel hint
/// authenticates the sender. Never return the embedded secret or routing data.
#[derive(Serialize)]
pub struct Preview {
    pub kind: Kind,
    pub room: Option<Uuid>,
    pub name: Option<String>,
    pub direct: bool,
    pub channel: Option<Uuid>,
    pub channel_name: Option<String>,
    pub peer: Option<String>,
    pub expires_at: Option<u64>,
}

pub struct Code {
    pub preview: Preview,
    pub legacy: String,
}

impl Code {
    /// One base64url layer containing [version, kind, channel name byte count],
    /// then optional UUID + UTF-8 name, then the original JSON payload. Keeping
    /// the JSON bytes avoids changing existing signed tickets on redemption.
    pub fn from_legacy(input: &str, snapshot: Option<&Snapshot>) -> Result<String> {
        let parsed = Self::parse(input)?;
        let info = &parsed.preview;
        let target = snapshot
            .filter(|s| {
                !info.direct && info.room.is_some() && s.room.as_ref().map(|r| r.id) == info.room
            })
            .and_then(|s| {
                s.channels
                    .iter()
                    .find(|c| Some(c.room) == info.room && Some(c.id) == s.text_channel)
            });
        Self::encode(&parsed.legacy, info.kind, target)
    }

    fn encode(legacy: &str, kind: Kind, target: Option<&Channel>) -> Result<String> {
        let data = legacy
            .strip_prefix(kind.prefix())
            .context("Unsupported invitation version")?;
        let mut bytes = vec![VERSION, kind.tag(), 0];
        if let Some(channel) = target.filter(|c| c.kind == ChannelKind::Text) {
            let name = crate::protocol::clean_name(&channel.name)?;
            bytes[2] = u8::try_from(name.len())?;
            bytes.extend_from_slice(channel.id.as_bytes());
            bytes.extend_from_slice(name.as_bytes());
        }
        bytes.extend(URL_SAFE_NO_PAD.decode(data)?);
        let code = format!("{PREFIX}{}", URL_SAFE_NO_PAD.encode(bytes));
        if code.len() > MAX_CODE && target.is_some() {
            // A large signed policy may leave no room for an optional hint.
            // Preserve a usable ticket rather than truncating any signed data.
            return Self::encode(legacy, kind, None);
        }
        ensure!(code.len() <= MAX_CODE, "Invitation is too long");
        Ok(code)
    }

    pub fn parse(input: &str) -> Result<Self> {
        ensure!(input.len() <= MAX_CODE, "Invitation is too long");
        let input = input.trim();
        let mut channel = None;
        let mut channel_name = None;
        let legacy = if let Some(encoded) = input.strip_prefix(PREFIX) {
            let data = URL_SAFE_NO_PAD
                .decode(encoded)
                .context("Invalid invitation")?;
            let [version, tag, length, rest @ ..] = &data[..] else {
                bail!("Incomplete invitation");
            };
            ensure!(*version == VERSION, "Unsupported invitation version");
            let kind = match *tag {
                b'r' => Kind::Room,
                b't' => Kind::Ticket,
                b'c' => Kind::Contact,
                _ => bail!("Unknown invitation type"),
            };
            let payload = if *length == 0 {
                rest
            } else {
                let end = 16 + usize::from(*length);
                ensure!(
                    kind != Kind::Contact && rest.len() > end,
                    "Invalid invitation channel"
                );
                channel = Some(Uuid::from_slice(&rest[..16])?);
                let name = std::str::from_utf8(&rest[16..end])?;
                channel_name = Some(crate::protocol::clean_name(name)?);
                &rest[end..]
            };
            format!("{}{}", kind.prefix(), URL_SAFE_NO_PAD.encode(payload))
        } else {
            input.to_owned()
        };

        let mut preview = Preview {
            kind: Kind::Room,
            room: None,
            name: None,
            direct: false,
            channel,
            channel_name,
            peer: None,
            expires_at: None,
        };
        if legacy.starts_with(Kind::Contact.prefix()) {
            preview.kind = Kind::Contact;
            preview.peer = Some(ChatNode::invitation_contact_id(&legacy)?);
        } else if legacy.starts_with(Kind::Ticket.prefix()) {
            let ticket = Ticket::decode(&legacy)?;
            preview.kind = Kind::Ticket;
            preview.room = Some(ticket.room);
            preview.name = Some(crate::protocol::clean_name(&ticket.name)?);
            preview.expires_at = Some(ticket.expires_at);
        } else {
            let room = Invitation::decode(&legacy)?;
            preview.room = Some(room.room);
            preview.name = Some(crate::protocol::clean_name(&room.name)?);
            preview.direct = room.capacity == 2;
            ensure!(
                !(preview.direct && channel.is_some()),
                "Invalid private invitation"
            );
        }
        Ok(Self { preview, legacy })
    }
}

impl ChatNode {
    /// Channel records follow the authenticated welcome on a separate stream.
    /// Treat the untrusted hint only as a selection among verified text channels.
    pub(crate) async fn select_invitation_channel(
        &self,
        room: Uuid,
        channel: Option<Uuid>,
        wait: bool,
    ) {
        let Some(id) = channel else { return };
        use tokio::time::{Duration, Instant, sleep};
        let deadline = Instant::now() + Duration::from_secs(2);
        loop {
            let Ok(channels) = self.list_channels() else {
                return;
            };
            let mut text = channels
                .iter()
                .filter(|c| c.room == room && c.kind == ChannelKind::Text);
            if text.clone().any(|c| c.id == id) {
                let _ = self.select_text_channel(id);
                return;
            }
            if !wait || Instant::now() >= deadline || channels.iter().any(|c| c.id == id) {
                let default = crate::channels::default_channel(room, ChannelKind::Text);
                if let Some(first) = text
                    .clone()
                    .find(|c| c.id == default.id)
                    .or_else(|| text.next())
                {
                    let _ = self.select_text_channel(first.id);
                }
                return;
            }
            sleep(Duration::from_millis(50)).await;
        }
    }
}

/// Hide entire codes in notification previews before truncating them. This is
/// independent of validity and handles recovery material defensively as well.
pub fn summary(text: &str) -> String {
    let mut result = String::new();
    let mut rest = text;
    while let Some(index) = rest.find("ochat") {
        result.push_str(&rest[..index]);
        rest = &rest[index..];
        if let Some(prefix) = [
            "ochat:",
            "ochat3:",
            "ochat2:",
            "ochat1:",
            "ochat-invite:",
            "ochat-contact2:",
            "ochat-recovery1:",
        ]
        .iter()
        .find(|p| rest.starts_with(*p))
        {
            result.push_str(if prefix.contains("recovery") {
                "[Private key]"
            } else {
                "[Invitation]"
            });
            rest = rest[prefix.len()..].trim_start_matches(|c: char| {
                c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '=')
            });
        } else {
            result.push_str("ochat");
            rest = &rest[5..];
        }
    }
    result.push_str(rest);
    result
}

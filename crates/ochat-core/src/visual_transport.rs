//! One bounded QUIC flight window per subscription and per media kind.
//! QUIC finish() only enqueues data. Keep the reservation until it is ACKed,
//! explicitly stopped, or reset at its deadline, without blocking capture.
use super::{MAX_PACKET, VisualCodec, VisualHeader, VisualKind, VisualSendStats};
use anyhow::{Result, ensure};
use bytes::Bytes;
use iroh::endpoint::{Connection, PathId};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

const MAX_FLIGHT_BYTES: usize = 2 * MAX_PACKET;
const MAX_FLIGHT_FRAMES: usize = 32;
const MAX_QUEUE: Duration = Duration::from_millis(100);
const KEY_RETRY: Duration = Duration::from_millis(500);

pub(crate) struct Viewer {
    pub session: Uuid,
    pub video: Lane,
    pub sound: Lane,
}

impl Viewer {
    pub fn new(session: Uuid) -> Self {
        Self {
            session,
            video: Lane::default(),
            sound: Lane::default(),
        }
    }

    pub fn stop_sound(&mut self) {
        self.sound.cancel.cancel();
        self.sound = Lane::default();
    }
}

impl Drop for Viewer {
    fn drop(&mut self) {
        self.video.cancel.cancel();
        self.sound.cancel.cancel();
    }
}

#[derive(Clone, Default)]
pub(crate) struct Lane {
    cancel: CancellationToken,
    window: Arc<Mutex<Window>>,
}

#[derive(Default)]
struct Window {
    inflight: Vec<(u64, Instant)>,
    bytes: usize,
    last: Option<u64>,
    last_key: Option<u64>,
    low: bool,
    broken: bool,
    requested: Option<Instant>,
    rate: DeliveryRate,
}

/// Measure growth relative to this QUIC route. A long but stable RTT on a
/// distant relay needs more frames in flight than a local connection.
#[derive(Default)]
struct DeliveryRate {
    route: Option<PathId>,
    base: Option<Duration>,
    inflated_since: Option<Instant>,
    start: Option<Instant>,
    acknowledged: usize,
    target: Option<u32>,
    pressure: u32,
    low_until: Option<(u32, Instant)>,
}

impl DeliveryRate {
    fn sample(&mut self, now: Instant, path: Option<(PathId, Duration)>) {
        let Some((route, rtt)) = path else { return };
        if self.route != Some(route) {
            *self = Self {
                route: Some(route),
                ..Self::default()
            };
        }
        let base = self.base.get_or_insert(rtt);
        *base = (*base).min(rtt);
        if rtt > *base + (*base / 2).max(Duration::from_millis(40)) {
            self.inflated_since.get_or_insert(now);
        } else {
            self.inflated_since = None;
            self.target = None;
        }
        let elapsed = now.duration_since(*self.start.get_or_insert(now));
        if elapsed >= Duration::from_millis(500) {
            if (self
                .inflated_since
                .is_some_and(|t| now.duration_since(t) >= Duration::from_millis(300))
                || self.pressure >= 3)
                && self.acknowledged != 0
            {
                // Leave headroom for voice, control, and retransmission.
                let target = (self.acknowledged as f64 * 8.0 * 0.8 / elapsed.as_secs_f64()) as u32;
                self.target = Some(target);
                self.low_until = Some((target, now + Duration::from_secs(8)));
            }
            self.start = Some(now);
            self.acknowledged = 0;
            self.pressure = 0;
        }
    }

    fn baseline(&self) -> Duration {
        self.base
            .unwrap_or(Duration::from_millis(100))
            .min(Duration::from_millis(500))
    }

    fn low_hint(&self, now: Instant) -> Option<u32> {
        self.low_until
            .filter(|(_, deadline)| now < *deadline)
            .map(|(rate, _)| rate)
    }
}

impl Window {
    fn admit(
        &mut self,
        h: &VisualHeader,
        now: Instant,
        prefer_low: bool,
        low_len: Option<usize>,
    ) -> (bool, bool) {
        if self.last.is_some_and(|previous| h.sequence <= previous) {
            return (false, false);
        }
        let vp8 = h.control.profile.codec == VisualCodec::Vp8;
        // A VP8 delta only makes sense in the encoder chain selected at the
        // preceding key. Never substitute a delta from the other rendition.
        let low = if h.key {
            prefer_low && low_len.is_some()
        } else {
            self.low
        };
        let length = if low { low_len.unwrap_or(0) } else { h.length };
        let delta_gap = vp8
            && !h.key
            && (self.broken
                || length == 0
                || self.last.and_then(|seq| seq.checked_add(1)) != Some(h.sequence));
        let horizon = self.rate.baseline() + MAX_QUEUE;
        let frames = ((horizon.as_secs_f64() * f64::from(h.control.profile.fps)).ceil() as usize)
            .clamp(3, MAX_FLIGHT_FRAMES);
        let full = self.inflight.len() >= frames
            || self.bytes + length > MAX_FLIGHT_BYTES
            || self
                .inflight
                .iter()
                .any(|(_, sent)| now.duration_since(*sent) > horizon);
        // Request a switch on the next aligned key while the current chain is
        // still healthy. Never request large keys while the queue is blocked.
        let switch = self.low != prefer_low && !h.key && (!prefer_low || low_len.is_some());
        let ask = (delta_gap || switch)
            && !full
            && vp8
            && self.bytes <= MAX_PACKET
            && self
                .requested
                .is_none_or(|t| now.duration_since(t) >= KEY_RETRY);
        if ask {
            self.requested = Some(now);
        }
        if full || delta_gap {
            self.rate.pressure = self.rate.pressure.saturating_add(u32::from(full));
            self.broken |= vp8;
            return (false, ask);
        }
        if vp8 && h.key {
            self.low = low;
            self.broken = false;
            self.last_key = Some(h.sequence);
        }
        self.inflight.push((h.sequence, now));
        self.bytes += length;
        self.last = Some(h.sequence);
        (true, ask)
    }

    fn complete(&mut self, seq: u64, length: usize, delivered: bool) {
        self.inflight.retain(|(n, _)| *n != seq);
        self.bytes -= length;
        if delivered {
            self.rate.acknowledged = self.rate.acknowledged.saturating_add(length);
        } else if self.last_key.is_some_and(|key| key <= seq) {
            self.rate.pressure = self.rate.pressure.saturating_add(1);
            // A late failure from a previous GOP cannot invalidate a newer key.
            self.broken = true;
        }
    }
}

impl VisualSendStats {
    fn observe(&mut self, rate: Option<u32>) {
        self.suggested_bitrate = if self.viewers == 0 {
            rate
        } else {
            self.suggested_bitrate.zip(rate).map(|(a, b)| a.max(b))
        };
        self.viewers += 1;
    }

    fn prefer_low(&mut self, hint: Option<u32>) -> bool {
        let Some(rate) = hint else {
            return false;
        };
        if self.viewers < 2
            || self
                .suggested_bitrate
                .is_some_and(|best| rate >= best - best / 4)
        {
            return false;
        }
        self.low_bitrate = Some(self.low_bitrate.map_or(rate, |other| other.min(rate)));
        true
    }
}

impl Lane {
    #[cfg(test)]
    pub fn simulate_slow_route(&self, conn: &Connection, rate: u32) {
        let mut window = self.window.lock().unwrap();
        window.rate.route = conn
            .paths()
            .iter()
            .find(|p| p.is_selected())
            .map(|p| p.id());
        window.rate.low_until = Some((rate, Instant::now() + Duration::from_secs(8)));
    }

    pub fn sample(&self, conn: &Connection, stats: &mut VisualSendStats) -> Option<u32> {
        let now = Instant::now();
        let path = conn
            .paths()
            .iter()
            .find(|p| p.is_selected())
            .map(|p| (p.id(), p.rtt()));
        let mut window = self.window.lock().unwrap();
        window.rate.sample(now, path);
        stats.observe(window.rate.target);
        window.rate.low_hint(now)
    }

    pub fn submit(
        self,
        conn: Connection,
        header: &VisualHeader,
        primary: &[Bytes; 2],
        low: Option<&[Bytes; 2]>,
        hint: Option<u32>,
        stats: &mut VisualSendStats,
    ) {
        let now = Instant::now();
        let (lifetime, chunks) = {
            let mut window = self.window.lock().unwrap();
            let prefer_low = header.control.kind == VisualKind::Screen
                && header.control.profile.codec == VisualCodec::Vp8
                && stats.prefer_low(hint);
            let (send, ask) = window.admit(header, now, prefer_low, low.map(|pair| pair[1].len()));
            stats.needs_keyframe |= ask;
            if !send {
                stats.congested += 1;
                return;
            }
            stats.sent += 1;
            let selected = if window.low {
                low.expect("secondary frame admitted")
            } else {
                primary
            };
            (
                window.rate.baseline() + Duration::from_millis(250),
                selected.clone(),
            )
        };
        let sequence = header.sequence;
        let length = chunks[1].len();
        let sound = header.control.kind == VisualKind::SystemAudio;
        tokio::spawn(async move {
            let delivered = self
                .transmit(conn, chunks, sound, now + lifetime)
                .await
                .unwrap_or(false);
            self.window
                .lock()
                .unwrap()
                .complete(sequence, length, delivered);
        });
    }

    async fn transmit(
        &self,
        conn: Connection,
        mut chunks: [Bytes; 2],
        sound: bool,
        deadline: Instant,
    ) -> Result<bool> {
        let mut stream = tokio::select! {
            biased;
            _ = self.cancel.cancelled() => return Ok(false),
            stream = tokio::time::timeout_at(deadline.into(), conn.open_uni()) => stream??,
        };
        // Encrypted control traffic uses priority 10. Voice remains a datagram.
        stream.set_priority(if sound { 1 } else { -10 })?;
        let delivered = tokio::select! {
            biased;
            _ = self.cancel.cancelled() => false,
            _ = tokio::time::sleep_until(deadline.into()) => false,
            result = async {
                stream.write_all_chunks(&mut chunks).await?;
                stream.finish()?;
                // Older viewers drop the receive stream after read_exact,
                // occasionally racing FIN. STOP_SENDING(0) is ambiguous even
                // for a fully displayed frame. Explicit overload uses code 1.
                Ok::<_, anyhow::Error>(stream.stopped().await?.is_none_or(|code| code == 0u32.into()))
            } => result.unwrap_or(false)
        };
        if !delivered {
            let _ = stream.reset(0u32.into());
        }
        Ok(delivered)
    }
}

/// Same big-endian size and JSON as protocol::write_frame. Share the immutable
/// header and payload between viewers and hand both chunks directly to QUIC.
pub(crate) fn chunks(header: &VisualHeader, data: Vec<u8>) -> Result<[Bytes; 2]> {
    let mut prefix = Vec::with_capacity(512);
    prefix.extend_from_slice(&[0; 4]);
    serde_json::to_writer(&mut prefix, header)?;
    let len = prefix.len() - 4;
    ensure!(len <= crate::protocol::MAX_FRAME, "Frame is too large");
    prefix[..4].copy_from_slice(&(len as u32).to_be_bytes());
    Ok([prefix.into(), data.into()])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::visual::{VisualControl, VisualProfile};

    fn frame() -> VisualHeader {
        VisualHeader {
            room: Uuid::new_v4(),
            control: VisualControl {
                connection: None,
                parent: None,
                media: Uuid::new_v4(),
                session: Uuid::new_v4(),
                kind: VisualKind::Screen,
                active: true,
                profile: VisualProfile {
                    codec: VisualCodec::Vp8,
                    width: 640,
                    height: 360,
                    fps: 30,
                },
            },
            sequence: 1,
            timestamp: 0,
            length: 12 * 1024,
            key: true,
        }
    }

    #[test]
    fn one_stalled_viewer_cannot_consume_another_viewers_window_or_sound() {
        let start = Instant::now();
        let mut h = frame();
        let slow = Viewer::new(h.control.session);
        let fast = Viewer::new(h.control.session);
        let mut sound = frame();
        sound.control.kind = VisualKind::SystemAudio;
        sound.control.profile.codec = VisualCodec::PcmStereo;
        sound.control.profile.fps = 50;
        sound.length = 3840;
        let mut good = fast.video.window.lock().unwrap();
        let mut stalled = slow.video.window.lock().unwrap();
        let mut audio = slow.sound.window.lock().unwrap();
        let mut delivered = 0;
        let mut resume = false;
        for seq in 1..=90 {
            let at = start + Duration::from_millis(seq * 33);
            h.sequence = seq;
            h.key = seq == 1 || resume;
            let (send, ask) = good.admit(&h, at, false, None);
            assert!(send && !ask);
            good.complete(seq, h.length, true);
            sound.sequence = seq;
            assert!(audio.admit(&sound, at, false, None).0);
            audio.complete(seq, sound.length, true);
            if seq == 45 {
                // Simulate clearing the second peer's congestion backlog.
                for (n, _) in stalled.inflight.clone() {
                    stalled.complete(n, h.length, false);
                }
            }
            let (send, ask) = stalled.admit(&h, at, false, None);
            resume = ask;
            if seq == 45 {
                assert!(!send && ask);
            } else if seq > 45 {
                assert!(send);
                stalled.complete(seq, h.length, true);
                delivered += 1;
            } else if seq > 7 {
                assert!(!send && !ask);
            }
            assert!(stalled.inflight.len() <= 7 && stalled.bytes <= MAX_FLIGHT_BYTES);
        }
        assert_eq!(delivered, 45);
        assert!(stalled.inflight.is_empty());
    }

    #[test]
    fn visual_window_accounts_for_real_rtt_and_rejects_broken_delta_chains() {
        let now = Instant::now();
        let mut window = Window::default();
        window
            .rate
            .sample(now, Some((PathId::default(), Duration::from_millis(210))));
        let mut h = frame();
        for seq in 1..=7 {
            h.sequence = seq;
            h.key = seq == 1;
            assert!(
                window
                    .admit(&h, now + Duration::from_millis((seq - 1) * 33), false, None)
                    .0
            );
        }
        window.complete(3, h.length, false);
        h.sequence = 8;
        assert_eq!(
            window.admit(&h, now + Duration::from_millis(231), false, None),
            (false, true)
        );
        h.sequence = 9;
        assert_eq!(
            window.admit(&h, now + Duration::from_millis(264), false, None),
            (false, false)
        );
        h.sequence = 10;
        h.key = true;
        assert!(
            window
                .admit(&h, now + Duration::from_millis(297), false, None)
                .0
        );
        window.complete(2, h.length, false);
        assert!(!window.broken, "a newer key supersedes the failed GOP");

        let mut limited = Window::default();
        h.length = MAX_PACKET;
        for n in 1..=3 {
            h.sequence = n;
            assert_eq!(limited.admit(&h, now, false, None).0, n <= 2);
        }
        assert_eq!(limited.bytes, MAX_FLIGHT_BYTES);
    }

    #[test]
    fn bitrate_feedback_requires_sustained_relative_rtt_growth_for_all_viewers() {
        let start = Instant::now();
        let mut rate = DeliveryRate::default();
        rate.sample(start, Some((PathId::default(), Duration::from_millis(80))));
        for ms in [100, 300, 500] {
            rate.acknowledged += 100_000;
            rate.sample(
                start + Duration::from_millis(ms),
                Some((PathId::default(), Duration::from_millis(170))),
            );
        }
        assert_eq!(rate.target, Some(3_840_000));
        let mut stats = VisualSendStats::default();
        stats.observe(rate.target);
        assert!(
            !stats.prefer_low(rate.target),
            "a single viewer uses the primary"
        );
        stats.observe(Some(1_000_000));
        assert!(stats.prefer_low(Some(1_000_000)));
        assert!(!stats.prefer_low(rate.target));
        assert_eq!(stats.suggested_bitrate, rate.target);
        stats.observe(None);
        assert_eq!(stats.suggested_bitrate, None);
        assert_eq!((stats.viewers, stats.low_bitrate), (3, Some(1_000_000)));
        rate.sample(
            start + Duration::from_millis(550),
            Some((PathId::default(), Duration::from_millis(90))),
        );
        assert_eq!(rate.target, None);
        assert_eq!(
            rate.low_hint(start + Duration::from_secs(8)),
            Some(3_840_000)
        );
        assert_eq!(rate.low_hint(start + Duration::from_secs(9)), None);
    }

    #[test]
    fn vp8_switches_only_on_keys_and_never_substitutes_another_encoders_delta() {
        let mut h = frame();
        let start = Instant::now();
        let mut viewer = Window::default();
        for (n, (key, prefer_low, low, admitted, chosen_low)) in [
            (true, false, true, true, false),
            (false, true, true, true, false), // Wait for aligned key.
            (true, true, true, true, true),
            (false, true, true, true, true),
            (false, true, false, false, true), // Secondary encoder missed a delta.
            (false, true, true, false, true),  // The secondary chain is broken.
            (true, true, false, true, false),  // Primary key can recover on its own.
            (false, true, true, true, false),
            (true, true, true, true, true),
            (false, false, true, true, true), // Keep low until a primary key.
            (true, false, true, true, false),
        ]
        .into_iter()
        .enumerate()
        {
            h.sequence = n as u64 + 1;
            h.key = key;
            let now = start + Duration::from_millis(n as u64 * 33);
            assert_eq!(
                viewer.admit(&h, now, prefer_low, low.then_some(1024)).0,
                admitted
            );
            assert_eq!(viewer.low, chosen_low);
            if admitted {
                let expected = if chosen_low { 1024 } else { h.length };
                assert_eq!(viewer.bytes, expected);
                viewer.complete(h.sequence, expected, true);
            }
        }
    }
}

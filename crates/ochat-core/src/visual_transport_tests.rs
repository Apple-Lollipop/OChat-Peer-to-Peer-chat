//! Device-free QUIC transport exercises with synthetic VP8-sized payloads.
use super::*;

async fn sharing_pair() -> (Arc<ChatNode>, Arc<ChatNode>, VisualControl) {
    let sender = ChatNode::start("Alice", false).await.unwrap();
    let viewer = ChatNode::start("Bob", false).await.unwrap();
    let invitation = sender.create_room("Video benchmark", 2).await.unwrap();
    viewer.join(&invitation).await.unwrap();
    let id = Uuid::new_v4();
    for (node, other) in [(&sender, &viewer), (&viewer, &sender)] {
        let mut call = Call::incoming(id, other.id(), "Peer".into(), now());
        call.accept(&other.id(), id, true, now()).unwrap();
        call.view.status = "active".into();
        *node.call.lock().unwrap() = Some(call);
        *node.audio.lock().unwrap() = Some(AudioSession::test_receiver());
    }
    for node in [&sender, &viewer] {
        node.broadcast(node.voice_wire(true)).await;
    }
    while !sender.snapshot().peers.iter().any(|p| p.voice)
        || !viewer.snapshot().peers.iter().any(|p| p.voice)
    {
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    let control = sender
        .start_visual_profile(
            VisualKind::Screen,
            VisualProfile {
                codec: VisualCodec::Vp8,
                width: 640,
                height: 360,
                fps: 30,
            },
        )
        .await
        .unwrap();
    while viewer.visual.lock().unwrap().remote.is_empty() {
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    viewer
        .watch_visual(&sender.id(), control.clone(), true, 1.0)
        .unwrap();
    while sender
        .screen_audience(control.session)
        .unwrap()
        .1
        .is_empty()
    {
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    (sender, viewer, control)
}

fn packet(key: bool) -> Vec<u8> {
    if key {
        let mut bytes = include_bytes!("../tests/fixtures/vp8-640x360.bin").to_vec();
        bytes.resize(64 * 1024, 0);
        bytes
    } else {
        vec![1; 12 * 1024]
    }
}

fn distribution(samples: &[Duration]) -> String {
    let mut sorted = samples.to_vec();
    sorted.sort_unstable();
    format!(
        "avg={:.2}ms p95={:.2}ms max={:.2}ms",
        sorted.iter().sum::<Duration>().as_secs_f64() * 1000. / sorted.len() as f64,
        sorted[(sorted.len() * 95).div_ceil(100) - 1].as_secs_f64() * 1000.,
        sorted.last().unwrap().as_secs_f64() * 1000.
    )
}

// Explicit opt-in because scheduling noise from concurrent test binaries distorts percentiles.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "timed local transport benchmark"]
async fn visual_transport_benchmark() {
    const FRAMES: u64 = 90;
    let (sender, viewer, control) = timeout(Duration::from_secs(12), sharing_pair())
        .await
        .unwrap();
    let mut ticks = sender.subscribe();
    let mut packets = viewer.subscribe();
    for run in 0..3 {
        let start = Instant::now();
        let receiver = tokio::spawn(async move {
            let mut received = Vec::new();
            while let Ok(Ok(event)) = timeout(Duration::from_secs(1), packets.recv()).await {
                if let Event::VisualPacket { sequence, key, .. } = event {
                    received.push((sequence, key, Instant::now()));
                    if sequence == (run + 1) * FRAMES {
                        break;
                    }
                }
            }
            received
        });
        let mut frame_times = Vec::new();
        let mut submission = Vec::new();
        let mut accepted = 0;
        timeout(Duration::from_secs(9), async {
            for n in 1..=FRAMES {
                while !matches!(ticks.recv().await.unwrap(), Event::VisualTick { .. }) {}
                let seq = run * FRAMES + n;
                let key = (n - 1) % 30 == 0;
                let bytes = packet(key);
                let before = Instant::now();
                frame_times.push(before);
                accepted += sender
                    .send_packet_bytes(control.clone(), seq, seq * 33_333, key, bytes)
                    .await
                    .unwrap();
                submission.push(before.elapsed());
            }
        })
        .await
        .unwrap();
        let received = timeout(Duration::from_secs(2), receiver)
            .await
            .unwrap()
            .unwrap();
        let cadence = frame_times
            .windows(2)
            .map(|w| w[1] - w[0])
            .collect::<Vec<_>>();
        let delay = received
            .iter()
            .map(|(seq, _, at)| *at - frame_times[(seq - run * FRAMES - 1) as usize])
            .collect::<Vec<_>>();
        eprintln!(
            "run {run} {:.2}s accepted={accepted} received={} keys={} {:.2}fps tick={} send={} arrival={}",
            start.elapsed().as_secs_f64(),
            received.len(),
            received.iter().filter(|(_, key, _)| *key).count(),
            (FRAMES - 1) as f64 / cadence.iter().sum::<Duration>().as_secs_f64(),
            distribution(&cadence),
            distribution(&submission),
            distribution(&delay)
        );
        assert_eq!(received.len(), FRAMES as usize, "lost frames on loopback");
        assert_eq!(accepted, FRAMES as usize);
        packets = viewer.subscribe();
    }
    sender.close().await;
    viewer.close().await;
}

async fn until(mut ready: impl FnMut() -> bool) {
    timeout(Duration::from_secs(8), async {
        while !ready() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap()
}

async fn next_packet(events: &mut broadcast::Receiver<Event>) -> (u64, Vec<u8>) {
    timeout(Duration::from_secs(2), async {
        loop {
            if let Event::VisualPacket { sequence, data, .. } = events.recv().await.unwrap() {
                return (sequence, STANDARD.decode(data).unwrap());
            }
        }
    })
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn visual_dual_bitrate_keeps_healthy_viewer_on_primary_through_secondary_gap() {
    let source = ChatNode::start("Alice", false).await.unwrap();
    let fast = ChatNode::start("Bob", false).await.unwrap();
    let slow = ChatNode::start("Carol", false).await.unwrap();
    let invitation = source.create_room("Video quality", 0).await.unwrap();
    fast.join(&invitation).await.unwrap();
    slow.join(&invitation).await.unwrap();
    let nodes = [&source, &fast, &slow];
    until(|| nodes.iter().all(|node| node.snapshot().peers.len() == 2)).await;
    let channel = source
        .list_channels()
        .unwrap()
        .into_iter()
        .find(|c| c.kind == crate::channels::ChannelKind::Voice)
        .unwrap()
        .id;
    for node in nodes {
        {
            let mut channels = node.channels.lock().unwrap();
            channels.voice = Some(channel);
            channels.session = Some(Uuid::new_v4());
        }
        *node.audio.lock().unwrap() = Some(AudioSession::test_receiver());
        node.broadcast(node.voice_wire(true)).await;
    }
    until(|| {
        nodes.iter().all(|node| {
            node.snapshot()
                .peers
                .iter()
                .all(|p| p.voice && p.voice_channel == Some(channel))
        })
    })
    .await;
    let control = source
        .start_visual_profile(
            VisualKind::Screen,
            VisualProfile {
                codec: VisualCodec::Vp8,
                width: 640,
                height: 360,
                fps: 30,
            },
        )
        .await
        .unwrap();
    for viewer in [&fast, &slow] {
        until(|| {
            viewer
                .visual
                .lock()
                .unwrap()
                .remote
                .contains_key(&(source.id(), VisualKind::Screen))
        })
        .await;
        viewer
            .watch_visual(&source.id(), control.clone(), true, 1.0)
            .unwrap();
    }
    until(|| source.screen_audience(control.session).unwrap().1.len() == 2).await;
    let mut fast_events = fast.subscribe();
    let mut slow_events = slow.subscribe();
    let conn = source.room.lock().unwrap().as_ref().unwrap().peers[&slow.id()]
        .conn
        .clone();
    let lane = source.visual.lock().unwrap().viewers[&(slow.id(), VisualKind::Screen)]
        .video
        .clone();
    for seq in 1..=7 {
        let key = matches!(seq, 1 | 3 | 6 | 7);
        let primary = packet(key);
        let low = if matches!(seq, 5 | 7) {
            None
        } else {
            let mut small = primary.clone();
            small.truncate(2048);
            Some(small)
        };
        if seq == 2 {
            lane.simulate_slow_route(&conn, 700_000);
        }
        let stats = source
            .send_visual_variants(
                control.clone(),
                seq,
                seq * 33_333,
                key,
                primary.clone(),
                low.clone(),
            )
            .await
            .unwrap();
        assert_eq!(stats.viewers, 2);
        assert_eq!(stats.sent, if seq == 5 { 1 } else { 2 });
        assert_eq!(
            stats.low_bitrate,
            if seq == 1 { None } else { Some(700_000) }
        );
        assert_eq!(stats.suggested_bitrate, None);
        assert_eq!(next_packet(&mut fast_events).await, (seq, primary.clone()));
        if seq != 5 {
            let expected = if matches!(seq, 3 | 4 | 6) {
                low.unwrap()
            } else {
                primary
            };
            assert_eq!(next_packet(&mut slow_events).await, (seq, expected));
        }
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    fast.watch_visual(&source.id(), control.clone(), false, 1.0)
        .unwrap();
    until(|| source.screen_audience(control.session).unwrap().1.len() == 1).await;
    let primary = packet(true);
    let remaining = source
        .send_visual_variants(
            control.clone(),
            8,
            8 * 33_333,
            true,
            primary.clone(),
            Some(primary[..2048].to_vec()),
        )
        .await
        .unwrap();
    assert_eq!(
        (remaining.viewers, remaining.sent, remaining.low_bitrate),
        (1, 1, None)
    );
    assert_eq!(next_packet(&mut slow_events).await, (8, primary));
    assert!(
        source
            .send_visual_variants(
                control,
                9,
                9 * 33_333,
                true,
                packet(true),
                Some(packet(false))
            )
            .await
            .is_err()
    );
    for node in nodes {
        node.close().await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn visual_reorders_a_delta_that_overtakes_its_key() {
    let (sender, viewer, control) = timeout(Duration::from_secs(12), sharing_pair())
        .await
        .unwrap();
    let mut events = viewer.subscribe();
    let conn = sender.room.lock().unwrap().as_ref().unwrap().peers[&viewer.id()]
        .conn
        .clone();
    for seq in [2, 1] {
        let key = seq == 1;
        let bytes = packet(key);
        let h = VisualHeader {
            room: sender.room_id().unwrap(),
            control: control.clone(),
            sequence: seq,
            timestamp: seq * 33_333,
            key,
            length: bytes.len(),
        };
        let mut stream = conn.open_uni().await.unwrap();
        stream
            .write_all_chunks(&mut chunks(&h, bytes).unwrap())
            .await
            .unwrap();
        stream.finish().unwrap();
        if seq == 2 {
            stream.stopped().await.unwrap();
        }
    }
    for seq in 1..=2 {
        assert_eq!(next_packet(&mut events).await, (seq, packet(seq == 1)));
    }
    sender.close().await;
    viewer.close().await;
}

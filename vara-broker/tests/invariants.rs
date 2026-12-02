use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;
use vara_broker::broker::{Shared, OUTBOUND_CHANNEL_CAPACITY};
use vara_broker::protocol::{BrokerMsg, CorrId, PlaybackCommand, PlaybackState};
use vara_broker::server::{handle_connection, MAX_LINE_BYTES};

fn sample_state(updated_by: &str, pos: f64) -> PlaybackState {
    PlaybackState {
        rev: 0,
        playing: true,
        position_sec: pos,
        rate: 1.0,
        buffering: false,
        ended: false,
        anchor_at_ms: 100.0,
        updated_by: updated_by.to_string(),
        host_client_id: "host".to_string(),
    }
}

#[tokio::test]
async fn inv09_and_inv12_host_uniqueness_and_room_isolation() {
    let shared = Shared::new();
    let (tx_a1, mut rx_a1) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);
    let (tx_a2, mut rx_a2) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);
    let (tx_b1, mut rx_b1) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);

    let s1 = shared.register("a1".into(), tx_a1).await;
    let s2 = shared.register("a2".into(), tx_a2).await;
    let s3 = shared.register("b1".into(), tx_b1).await;
    assert!(s1 < s2 && s2 < s3);

    shared.handle_join("a1", "room-alpha", "A1".into()).await;
    shared.handle_join("a2", "room-alpha", "A2".into()).await;
    shared.handle_join("b1", "room-beta", "B1".into()).await;

    while rx_a1.try_recv().is_ok() {}
    while rx_a2.try_recv().is_ok() {}
    while rx_b1.try_recv().is_ok() {}

    shared
        .handle_cmd(
            "a1",
            "room-alpha",
            PlaybackCommand::Pause {
                origin: "local".into(),
                corr: CorrId {
                    member: "a1".into(),
                    seq: 1,
                },
                rev: 0,
                at_ms: 10.0,
            },
        )
        .await;

    // Delivered to a2 in room-alpha, NEVER to b1 in room-beta
    assert!(matches!(rx_a2.try_recv().unwrap(), BrokerMsg::Cmd { room, .. } if room == "room-alpha"));
    assert!(rx_b1.try_recv().is_err());

    // Host leaves room-alpha -> a2 is elected unique host
    shared.handle_leave("a1").await;
    {
        let st = shared.state.lock().await;
        let room_a = &st.rooms["room-alpha"];
        assert_eq!(room_a.host.as_deref(), Some("a2"));
        assert_eq!(room_a.members, vec!["a2".to_string()]);
    }
}

#[tokio::test]
async fn inv11_frame_exceeding_max_line_bytes_rejected_before_parsing() {
    let shared = Shared::new();
    let (mut client_io, server_io) = tokio::io::duplex(256 * 1024);
    let srv = tokio::spawn(handle_connection(server_io, shared.clone()));

    let oversized = format!(
        r#"{{"t":"join","room":"r","clientId":"evil","name":"{}"}}"#,
        "X".repeat(MAX_LINE_BYTES)
    );
    assert!(oversized.len() > MAX_LINE_BYTES);
    client_io.write_all(oversized.as_bytes()).await.unwrap();
    client_io.write_all(b"\n").await.unwrap();
    client_io.flush().await.unwrap();

    tokio::time::timeout(Duration::from_secs(2), srv)
        .await
        .expect("server must close oversized frame")
        .unwrap();
    assert_eq!(shared.client_count().await, 0);
}

#[tokio::test]
async fn inv13_author_spoof_still_excludes_authenticated_sender_and_delivers_to_guest() {
    // Reproduces Z3 model from formal/invariants/broker-author-spoof-fanout.smt2:
    // senderClientId = host (1), payloadAuthor = guest (2).
    let shared = Shared::new();
    let (tx_host, mut rx_host) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);
    let (tx_guest, mut rx_guest) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);

    shared.register("host".into(), tx_host).await;
    shared.register("guest".into(), tx_guest).await;
    shared.handle_join("host", "r1", "Host".into()).await;
    shared.handle_join("guest", "r1", "Guest".into()).await;
    while rx_host.try_recv().is_ok() {}
    while rx_guest.try_recv().is_ok() {}

    // Host sends a State with spoofed updated_by = "guest"
    shared
        .handle_state("host", "r1", sample_state("guest", 42.0))
        .await;

    // Fixed in Wave 2: authenticated sender (`host`) never receives its own echo,
    // `updated_by` is stamped to `host`, and `guest` receives the update.
    assert!(rx_host.try_recv().is_err());
    match rx_guest.try_recv() {
        Ok(BrokerMsg::State { state, .. }) => assert_eq!(state.updated_by, "host"),
        other => panic!("expected BrokerMsg::State for guest, got {other:?}"),
    }

    // Same fix in handle_cmd when corr.member = "guest"
    shared
        .handle_cmd(
            "host",
            "r1",
            PlaybackCommand::Seek {
                origin: "local".into(),
                corr: CorrId {
                    member: "guest".into(),
                    seq: 9,
                },
                rev: 0,
                at_ms: 200.0,
                position_seconds: 99.0,
            },
        )
        .await;
    assert!(rx_host.try_recv().is_err());
    assert!(matches!(rx_guest.try_recv(), Ok(BrokerMsg::Cmd { .. })));
}

#[tokio::test]
async fn inv10_server_roundtrip_monotone_rev() {
    let shared = Shared::new();
    let (c_io, s_io) = tokio::io::duplex(8192);
    let _srv = tokio::spawn(handle_connection(s_io, shared.clone()));
    let (r, mut w) = tokio::io::split(c_io);
    let mut reader = BufReader::new(r);

    w.write_all(br#"{"t":"join","room":"room-z","clientId":"h","name":"Host"}"#)
        .await
        .unwrap();
    w.write_all(b"\n").await.unwrap();
    w.flush().await.unwrap();

    let mut line = String::new();
    reader.read_line(&mut line).await.unwrap();
    assert!(line.contains(r#""rev":0"#));
}

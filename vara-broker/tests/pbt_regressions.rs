//! Deterministic zero-dependency Property-Based Tests for `vara-broker`.
//! Covers historical regression classes across JSONL framing, frame size caps,
//! client hijacking guards, atomic host election & re-election, monotone rev,
//! room isolation, and bounded slow-consumer channels.

use std::collections::HashSet;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;
use vara_broker::broker::{Shared, OUTBOUND_CHANNEL_CAPACITY};
use vara_broker::protocol::{BrokerMsg, ClientMsg, CorrId, PlaybackCommand, PlaybackState, Role};
use vara_broker::server::{handle_connection, MAX_LINE_BYTES};

const DEFAULT_SEED: u64 = 0x5641_5241_4252_4B52; // "VARABRKR"
const TRIALS: usize = 100;

struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Self {
        Self(if seed == 0 { 0x9e37_79b9_7f4a_7c15 } else { seed })
    }

    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    fn gen_range(&mut self, lo: usize, hi: usize) -> usize {
        if lo >= hi {
            return lo;
        }
        lo + (self.next_u64() as usize) % (hi - lo)
    }

    fn gen_bool(&mut self) -> bool {
        (self.next_u64() & 1) == 1
    }

    fn token(&mut self, min_len: usize, max_len: usize) -> String {
        const CHARS: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-";
        let len = self.gen_range(min_len, max_len + 1);
        let mut s = String::with_capacity(len);
        for _ in 0..len {
            s.push(CHARS[self.gen_range(0, CHARS.len())] as char);
        }
        s
    }
}

fn drain_all(rx: &mut mpsc::Receiver<BrokerMsg>) -> Vec<BrokerMsg> {
    let mut out = Vec::new();
    while let Ok(m) = rx.try_recv() {
        out.push(m);
    }
    out
}

fn make_cmd(member: &str, seq: u64, kind: usize, pos: f64) -> PlaybackCommand {
    let corr = CorrId {
        member: member.to_string(),
        seq,
    };
    match kind % 3 {
        0 => PlaybackCommand::Play {
            origin: "local".to_string(),
            corr,
            rev: 0,
            at_ms: 1000.0,
        },
        1 => PlaybackCommand::Pause {
            origin: "local".to_string(),
            corr,
            rev: 0,
            at_ms: 1000.0,
        },
        _ => PlaybackCommand::Seek {
            origin: "local".to_string(),
            corr,
            rev: 0,
            at_ms: 1000.0,
            position_seconds: pos,
        },
    }
}

fn make_state(host: &str, pos: f64, playing: bool) -> PlaybackState {
    PlaybackState {
        rev: 0,
        playing,
        position_sec: pos,
        rate: 1.0,
        buffering: false,
        ended: false,
        anchor_at_ms: 1234.0,
        updated_by: host.to_string(),
        host_client_id: host.to_string(),
    }
}

#[test]
fn pbt_brk_01_protocol_roundtrip_preserves_cmd_and_state_shapes() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 1);
    for trial in 0..TRIALS {
        let room = rng.token(4, 10);
        let cid = rng.token(3, 12);
        let seq = rng.gen_range(1, 10_000) as u64;
        let pos = (rng.gen_range(0, 72_000) as f64) / 10.0;
        let cmd = make_cmd(&cid, seq, trial, pos);

        let wire = serde_json::to_string(&ClientMsg::Cmd {
            room: room.clone(),
            cmd: cmd.clone(),
        })
        .unwrap();
        let back: ClientMsg = serde_json::from_str(&wire).unwrap();
        match back {
            ClientMsg::Cmd {
                room: r2,
                cmd: c2,
            } => {
                assert_eq!(r2, room, "trial {trial}");
                assert_eq!(c2, cmd, "trial {trial}");
            }
            _ => panic!("trial {trial}: expected Cmd"),
        }
    }
}

#[tokio::test]
async fn pbt_brk_02_oversized_jsonl_frame_always_drops_connection_cleanly() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 2);
    for trial in 0..25 {
        let shared = Shared::new();
        let (mut client_io, server_io) = tokio::io::duplex(256 * 1024);
        let srv = tokio::spawn(handle_connection(server_io, shared.clone()));

        let extra = rng.gen_range(1, 4096);
        let payload = format!(
            r#"{{"t":"join","room":"r","clientId":"big{}","name":"{}"}}"#,
            trial,
            "X".repeat(MAX_LINE_BYTES + extra)
        );
        let _ = client_io.write_all(payload.as_bytes()).await;
        let _ = client_io.write_all(b"\n").await;
        let _ = client_io.flush().await;

        tokio::time::timeout(Duration::from_secs(2), srv)
            .await
            .expect("oversized frame must terminate connection")
            .unwrap();
        assert_eq!(shared.client_count().await, 0, "trial {trial}");
    }
}

#[tokio::test]
async fn pbt_brk_03_malformed_and_garbage_lines_never_crash_or_disconnect_healthy_session() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 3);
    let shared = Shared::new();
    let (client_io, server_io) = tokio::io::duplex(16 * 1024);
    let srv = tokio::spawn(handle_connection(server_io, shared.clone()));

    let (read_half, mut write_half) = tokio::io::split(client_io);
    let mut reader = BufReader::new(read_half);

    for trial in 0..40 {
        let garbage = match trial % 4 {
            0 => "{not valid json".to_string(),
            1 => r#"{"t":"unknownVariant","foo":1}"#.to_string(),
            2 => "   ".to_string(),
            _ => rng.token(1, 64),
        };
        write_half.write_all(garbage.as_bytes()).await.unwrap();
        write_half.write_all(b"\n").await.unwrap();
    }
    // Follow with a valid join to prove connection survived malformed frames cleanly
    write_half
        .write_all(br#"{"t":"join","room":"survive","clientId":"c1","name":"Alice"}"#)
        .await
        .unwrap();
    write_half.write_all(b"\n").await.unwrap();
    write_half.flush().await.unwrap();

    let mut line = String::new();
    tokio::time::timeout(Duration::from_secs(2), reader.read_line(&mut line))
        .await
        .expect("join welcome should arrive after garbage")
        .unwrap();
    let msg: BrokerMsg = serde_json::from_str(line.trim()).unwrap();
    assert!(matches!(msg, BrokerMsg::Welcome { role: Role::Host, .. }));

    drop(write_half);
    drop(reader);
    let _ = tokio::time::timeout(Duration::from_secs(2), srv).await;
}

#[tokio::test]
async fn pbt_brk_04_rekey_client_blocks_hijacking_and_empty_ids() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 4);
    for trial in 0..TRIALS {
        let shared = Shared::new();
        let (tx1, _rx1) = mpsc::channel(16);
        let (tx2, mut rx2) = mpsc::channel(16);

        let target = rng.token(4, 12);
        shared.register(target.clone(), tx1).await;
        shared.register("placeholder".into(), tx2).await;

        assert!(!shared.rekey_client("placeholder", &target).await, "trial {trial}");
        assert!(!shared.rekey_client("placeholder", "").await, "trial {trial}");
        let msgs = drain_all(&mut rx2);
        assert!(
            msgs.iter().any(|m| matches!(m, BrokerMsg::Error { code, .. } if code == "client_id_in_use")),
            "trial {trial}"
        );
    }
}

#[tokio::test]
async fn pbt_brk_05_first_joiner_is_sole_host_and_subsequent_joiners_are_guests() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 5);
    for trial in 0..TRIALS {
        let shared = Shared::new();
        let room = format!("room-{trial}");
        let n = rng.gen_range(2, 8);
        let mut rxs = Vec::new();
        let mut cids = Vec::new();

        for i in 0..n {
            let cid = format!("c{i}-{}", rng.token(2, 6));
            let (tx, rx) = mpsc::channel(32);
            shared.register(cid.clone(), tx).await;
            shared.handle_join(&cid, &room, format!("User{i}")).await;
            cids.push(cid);
            rxs.push(rx);
        }

        for (i, rx) in rxs.iter_mut().enumerate() {
            let msgs = drain_all(rx);
            let welcome = msgs.iter().find(|m| matches!(m, BrokerMsg::Welcome { .. })).unwrap();
            match welcome {
                BrokerMsg::Welcome { role, members, .. } => {
                    if i == 0 {
                        assert_eq!(*role, Role::Host, "trial {trial}");
                    } else {
                        assert_eq!(*role, Role::Guest, "trial {trial}");
                    }
                    let host_count = members.iter().filter(|m| m.is_host).count();
                    assert_eq!(host_count, 1, "trial {trial}: exactly 1 host invariant");
                }
                _ => unreachable!(),
            }
        }
    }
}

#[tokio::test]
async fn pbt_brk_06_host_disconnect_reelects_oldest_remaining_member_by_join_seq() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 6);
    for trial in 0..TRIALS {
        let shared = Shared::new();
        let room = format!("reelect-{trial}");
        let n = rng.gen_range(3, 7);
        let mut clients = Vec::new();
        for i in 0..n {
            let cid = format!("m{i}");
            let (tx, rx) = mpsc::channel(64);
            let seq = shared.register(cid.clone(), tx).await;
            clients.push((seq, cid, rx));
        }
        // Join in order so m0 is initial host
        for (_, cid, _) in &clients {
            shared.handle_join(cid, &room, cid.clone()).await;
        }
        for (_, _, rx) in &mut clients {
            let _ = drain_all(rx);
        }

        // Host leaves -> lowest remaining join_seq (m1) must become host
        shared.handle_leave(&clients[0].1).await;
        let expected_new_host = clients[1].1.clone();
        for (_, _, rx) in &mut clients[1..] {
            let msgs = drain_all(rx);
            assert!(
                msgs.iter().any(|m| matches!(m, BrokerMsg::HostChanged { host_client_id, .. } if *host_client_id == expected_new_host)),
                "trial {trial}: expected {expected_new_host} to be re-elected"
            );
        }
        let _ = rng.gen_bool();
    }
}

#[tokio::test]
async fn pbt_brk_07_rev_is_strictly_monotone_across_interleaved_cmds_and_states() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 7);
    for trial in 0..TRIALS {
        let shared = Shared::new();
        let room = format!("rev-{trial}");
        let (tx_h, _rx_h) = mpsc::channel(256);
        let (tx_g, mut rx_g) = mpsc::channel(256);
        shared.register("host".into(), tx_h).await;
        shared.register("guest".into(), tx_g).await;
        shared.handle_join("host", &room, "H".into()).await;
        shared.handle_join("guest", &room, "G".into()).await;
        let _ = drain_all(&mut rx_g);

        let ops = rng.gen_range(5, 25);
        for step in 1..=ops {
            if rng.gen_bool() {
                let cmd = make_cmd("host", step as u64, step, step as f64 * 1.5);
                shared.handle_cmd("host", &room, cmd).await;
            } else {
                let st = make_state("host", step as f64 * 2.0, rng.gen_bool());
                shared.handle_state("host", &room, st).await;
            }
        }

        let msgs = drain_all(&mut rx_g);
        let mut prev_rev = 0u64;
        for m in msgs {
            let rev = match m {
                BrokerMsg::Cmd { cmd, .. } => cmd.rev(),
                BrokerMsg::State { rev, .. } => rev,
                _ => continue,
            };
            assert_eq!(rev, prev_rev + 1, "trial {trial}: rev must increment by 1");
            prev_rev = rev;
        }
        assert_eq!(prev_rev, ops as u64, "trial {trial}");
    }
}

#[tokio::test]
async fn pbt_brk_08_guest_cannot_issue_cmd_or_state_and_never_bumps_rev() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 8);
    for trial in 0..TRIALS {
        let shared = Shared::new();
        let room = format!("auth-{trial}");
        let (tx_h, mut rx_h) = mpsc::channel(64);
        let (tx_g, mut rx_g) = mpsc::channel(64);
        shared.register("host".into(), tx_h).await;
        shared.register("guest".into(), tx_g).await;
        shared.handle_join("host", &room, "H".into()).await;
        shared.handle_join("guest", &room, "G".into()).await;
        let _ = drain_all(&mut rx_h);
        let _ = drain_all(&mut rx_g);

        if rng.gen_bool() {
            shared
                .handle_cmd("guest", &room, make_cmd("guest", 1, trial, 12.0))
                .await;
        } else {
            shared
                .handle_state("guest", &room, make_state("guest", 99.0, true))
                .await;
        }

        assert!(drain_all(&mut rx_h).is_empty(), "trial {trial}: guest action leaked to host");
        let g_msgs = drain_all(&mut rx_g);
        assert!(
            g_msgs.iter().any(|m| matches!(m, BrokerMsg::Error { code, .. } if code == "not_host")),
            "trial {trial}"
        );
        let st = shared.state.lock().await;
        assert_eq!(st.rooms.get(&room).unwrap().rev, 0, "trial {trial}");
        assert!(st.rooms.get(&room).unwrap().snapshot.is_none(), "trial {trial}");
    }
}

#[tokio::test]
async fn pbt_brk_09_strict_room_isolation_across_arbitrary_rooms() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 9);
    for trial in 0..TRIALS {
        let shared = Shared::new();
        let room_a = format!("A-{}", rng.token(3, 6));
        let room_b = format!("B-{}", rng.token(3, 6));
        let (tx_ha, mut rx_ha) = mpsc::channel(32);
        let (tx_ga, mut rx_ga) = mpsc::channel(32);
        let (tx_hb, mut rx_hb) = mpsc::channel(32);
        shared.register("ha".into(), tx_ha).await;
        shared.register("ga".into(), tx_ga).await;
        shared.register("hb".into(), tx_hb).await;

        shared.handle_join("ha", &room_a, "HA".into()).await;
        shared.handle_join("ga", &room_a, "GA".into()).await;
        shared.handle_join("hb", &room_b, "HB".into()).await;
        let _ = drain_all(&mut rx_ha);
        let _ = drain_all(&mut rx_ga);
        let _ = drain_all(&mut rx_hb);

        shared.handle_cmd("ha", &room_a, make_cmd("ha", 1, trial, 33.0)).await;
        shared.handle_state("ha", &room_a, make_state("ha", 33.0, true)).await;

        assert_eq!(drain_all(&mut rx_ga).len(), 2, "trial {trial}: room A guest gets both");
        assert!(drain_all(&mut rx_hb).is_empty(), "trial {trial}: room B leaked room A msgs");

        // Cross-room command attempt by hb in room_a must fail
        shared.handle_cmd("hb", &room_a, make_cmd("hb", 1, 0, 0.0)).await;
        assert!(drain_all(&mut rx_ga).is_empty(), "trial {trial}: cross-room cmd leaked");
    }
}

#[tokio::test]
async fn pbt_brk_10_fanout_always_excludes_author_and_reaches_all_peers() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 10);
    for trial in 0..TRIALS {
        let shared = Shared::new();
        let room = format!("fan-{trial}");
        let n = rng.gen_range(2, 7);
        let mut rxs = Vec::new();
        for i in 0..n {
            let cid = format!("c{i}");
            let (tx, rx) = mpsc::channel(32);
            shared.register(cid.clone(), tx).await;
            shared.handle_join(&cid, &room, cid.clone()).await;
            rxs.push((cid, rx));
        }
        for (_, rx) in &mut rxs {
            let _ = drain_all(rx);
        }

        shared.handle_cmd("c0", &room, make_cmd("c0", 1, trial, 5.0)).await;
        for (i, (_, rx)) in rxs.iter_mut().enumerate() {
            let msgs = drain_all(rx);
            if i == 0 {
                assert!(msgs.is_empty(), "trial {trial}: author received echo");
            } else {
                assert_eq!(msgs.len(), 1, "trial {trial}: peer {i} missed fanout");
            }
        }
    }
}

#[tokio::test]
async fn pbt_brk_11_room_switch_leaves_previous_room_and_prunes_empty_rooms() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 11);
    for trial in 0..TRIALS {
        let shared = Shared::new();
        let r1 = format!("R1-{}", rng.token(2, 5));
        let r2 = format!("R2-{}", rng.token(2, 5));
        let (tx1, _rx1) = mpsc::channel(32);
        let (tx2, mut rx2) = mpsc::channel(32);
        shared.register("u1".into(), tx1).await;
        shared.register("u2".into(), tx2).await;

        shared.handle_join("u1", &r1, "U1".into()).await;
        shared.handle_join("u2", &r1, "U2".into()).await;
        let _ = drain_all(&mut rx2);

        // u1 switches to r2 -> u2 becomes host of r1
        shared.handle_join("u1", &r2, "U1".into()).await;
        let msgs2 = drain_all(&mut rx2);
        assert!(
            msgs2.iter().any(|m| matches!(m, BrokerMsg::HostChanged { host_client_id, .. } if host_client_id == "u2")),
            "trial {trial}"
        );

        // u2 leaves -> r1 must be pruned completely
        shared.handle_leave("u2").await;
        let st = shared.state.lock().await;
        assert!(!st.rooms.contains_key(&r1), "trial {trial}: empty room r1 not pruned");
        let members_r2: HashSet<_> = st.rooms.get(&r2).unwrap().members.iter().collect();
        assert!(members_r2.contains(&"u1".to_string()), "trial {trial}");
    }
}

#[tokio::test]
async fn pbt_brk_12_slow_consumer_bounded_channel_drops_without_blocking_peers() {
    let shared = Shared::new();
    let room = "slow-room";
    let (tx_h, _rx_h) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);
    let (tx_fast, mut rx_fast) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY * 2);
    let (tx_slow, _rx_slow_unread) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);

    shared.register("host".into(), tx_h).await;
    shared.register("fast".into(), tx_fast).await;
    shared.register("slow".into(), tx_slow).await;
    shared.handle_join("host", room, "H".into()).await;
    shared.handle_join("fast", room, "F".into()).await;
    shared.handle_join("slow", room, "S".into()).await;
    let _ = drain_all(&mut rx_fast);

    let flood = OUTBOUND_CHANNEL_CAPACITY + 64;
    for seq in 1..=flood {
        shared
            .handle_cmd("host", room, make_cmd("host", seq as u64, seq, seq as f64))
            .await;
    }
    let fast_msgs = drain_all(&mut rx_fast);
    assert_eq!(fast_msgs.len(), flood, "fast peer must receive all {flood} msgs without blocking on slow peer");
}

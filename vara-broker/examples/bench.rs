use std::sync::Arc;
use std::time::Instant;
use tokio::sync::mpsc;
use vara_broker::broker::{Shared, OUTBOUND_CHANNEL_CAPACITY};
use vara_broker::protocol::{BrokerMsg, ClientMsg, CorrId, PlaybackCommand, PlaybackState};

fn sample_state(i: u64) -> PlaybackState {
    PlaybackState {
        rev: i,
        playing: true,
        position_sec: i as f64 * 0.5,
        rate: 1.0,
        buffering: false,
        ended: false,
        anchor_at_ms: 1700000000000.0 + i as f64,
        updated_by: "host".to_string(),
        host_client_id: "host".to_string(),
    }
}

fn sample_cmd(i: u64) -> PlaybackCommand {
    PlaybackCommand::Seek {
        origin: "local".to_string(),
        corr: CorrId {
            member: "host".to_string(),
            seq: i,
        },
        rev: i,
        at_ms: 1700000000000.0 + i as f64,
        position_seconds: 123.45,
    }
}

async fn bench_fanout(clients: usize, broadcasts: usize) -> f64 {
    let shared = Shared::new();
    let (tx_host, mut rx_host) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);
    shared.register("host".into(), tx_host).await;
    shared.handle_join("host", "room", "Host".into()).await;
    while rx_host.try_recv().is_ok() {}

    let mut rxs = Vec::with_capacity(clients);
    for c in 0..clients {
        let (tx, mut rx) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);
        let cid = format!("guest-{c}");
        shared.register(cid.clone(), tx).await;
        shared.handle_join(&cid, "room", format!("Guest {c}")).await;
        while rx.try_recv().is_ok() {}
        while rx_host.try_recv().is_ok() {}
        rxs.push(rx);
    }

    let t0 = Instant::now();
    for i in 0..broadcasts {
        if i % 4 == 0 {
            shared
                .handle_cmd("host", "room", sample_cmd(i as u64))
                .await;
        } else {
            shared
                .handle_state("host", "room", sample_state(i as u64))
                .await;
        }
        for rx in &mut rxs {
            while let Ok(msg) = rx.try_recv() {
                // Mirror what write_loop does per peer: serialize JSONL frame.
                let s = serde_json::to_string(&msg).unwrap();
                std::hint::black_box(s);
            }
        }
    }
    t0.elapsed().as_secs_f64() * 1000.0
}

async fn bench_fanout_framed(clients: usize, broadcasts: usize) -> f64 {
    let shared = Shared::new();
    let (tx_host, mut rx_host) = mpsc::channel::<Arc<String>>(OUTBOUND_CHANNEL_CAPACITY);
    shared.register_framed("host".into(), tx_host).await;
    shared.handle_join("host", "room", "Host".into()).await;
    while rx_host.try_recv().is_ok() {}

    let mut rxs = Vec::with_capacity(clients);
    for c in 0..clients {
        let (tx, mut rx) = mpsc::channel::<Arc<String>>(OUTBOUND_CHANNEL_CAPACITY);
        let cid = format!("guest-{c}");
        shared.register_framed(cid.clone(), tx).await;
        shared.handle_join(&cid, "room", format!("Guest {c}")).await;
        while rx.try_recv().is_ok() {}
        while rx_host.try_recv().is_ok() {}
        rxs.push(rx);
    }

    let t0 = Instant::now();
    for i in 0..broadcasts {
        if i % 4 == 0 {
            shared
                .handle_cmd("host", "room", sample_cmd(i as u64))
                .await;
        } else {
            shared
                .handle_state("host", "room", sample_state(i as u64))
                .await;
        }
        for rx in &mut rxs {
            while let Ok(frame) = rx.try_recv() {
                std::hint::black_box(frame.as_bytes());
            }
        }
    }
    t0.elapsed().as_secs_f64() * 1000.0
}

fn bench_protocol_roundtrip(iters: usize) -> f64 {
    let raw = r#"{"t":"state","room":"vara-room-1","state":{"rev":42,"playing":true,"positionSec":123.45,"rate":1.0,"buffering":false,"ended":false,"anchorAtMs":1700000000000.0,"updatedBy":"host","hostClientId":"host"}}"#;
    let msg_out = BrokerMsg::State {
        room: "vara-room-1".to_string(),
        state: sample_state(42),
        rev: 42,
    };
    let t0 = Instant::now();
    for _ in 0..iters {
        let parsed: ClientMsg = serde_json::from_str(raw).unwrap();
        let serialized = serde_json::to_string(&msg_out).unwrap();
        std::hint::black_box((parsed, serialized));
    }
    t0.elapsed().as_secs_f64() * 1000.0
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    // Warmup
    let _ = bench_fanout(10, 50).await;
    let _ = bench_fanout_framed(10, 50).await;
    let _ = bench_protocol_roundtrip(1000);

    let proto_ms = bench_protocol_roundtrip(20_000);
    let fanout_20_ms = bench_fanout(20, 1000).await;
    let fanout_100_ms = bench_fanout(100, 1000).await;
    let fanout_framed_20_ms = bench_fanout_framed(20, 1000).await;
    let fanout_framed_100_ms = bench_fanout_framed(100, 1000).await;

    println!(
        "{{\"protocol_20k_ms\":{:.3},\"fanout_20x1k_ms\":{:.3},\"fanout_100x1k_ms\":{:.3},\"fanout_framed_20x1k_ms\":{:.3},\"fanout_framed_100x1k_ms\":{:.3}}}",
        proto_ms, fanout_20_ms, fanout_100_ms, fanout_framed_20_ms, fanout_framed_100_ms
    );
}

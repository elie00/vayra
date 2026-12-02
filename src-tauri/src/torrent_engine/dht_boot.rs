use std::net::SocketAddr;
use std::time::Duration;

use futures_util::StreamExt;
use librqbit::dht::{Dht, DhtBuilder, DhtConfig, Id20};
use tokio::time::{timeout_at, Instant};

/// librqbit's own bootstrap nodes. router.bittorrent.com, router.utorrent.com and
/// dht.aelitis.com no longer answer, and librqbit retried each of them every
/// minute or two for a whole day, logging a warning every time.
pub async fn build() -> Option<Dht> {
    match DhtBuilder::with_config(DhtConfig::default()).await {
        Ok(d) => Some(d),
        Err(e) => {
            eprintln!("[torrent-engine] side DHT unavailable: {e:#}");
            None
        }
    }
}

pub fn node_count(dht: &Dht) -> usize {
    dht.stats().routing_table_size
}

pub fn info_hash_from_magnet(magnet: &str) -> Option<Id20> {
    let lower = magnet.to_ascii_lowercase();
    let start = lower.find("btih:")? + 5;
    let hex: String = lower[start..]
        .chars()
        .take_while(|c| c.is_ascii_hexdigit())
        .collect();
    if hex.len() == 40 {
        hex.parse::<Id20>().ok()
    } else {
        None
    }
}

/// Early-burst peer harvest: hand initial peers to librqbit as soon as we have a
/// healthy seed batch (12 peers) or once the short burst window (450ms) elapses
/// with at least one peer, so tracker + librqbit DHT metadata fetch starts over
/// a second sooner instead of blocking for the full budget.
const EARLY_PEER_TARGET: usize = 12;
const EARLY_BURST_MS: u64 = 450;

pub async fn seed_peers(dht: &Dht, magnet: &str, max: usize, budget: Duration) -> Vec<SocketAddr> {
    let Some(id) = info_hash_from_magnet(magnet) else {
        return Vec::new();
    };
    let stream = dht.get_peers(id, None);
    collect_seed_peers(stream, max, budget).await
}

async fn collect_seed_peers<S>(mut stream: S, max: usize, budget: Duration) -> Vec<SocketAddr>
where
    S: futures_util::Stream<Item = SocketAddr> + Unpin,
{
    if max == 0 {
        return Vec::new();
    }
    let mut out: Vec<SocketAddr> = Vec::new();
    let started = Instant::now();
    let hard_deadline = started + budget;
    let early_deadline = started + Duration::from_millis(EARLY_BURST_MS).min(budget);
    while out.len() < max {
        let deadline = if out.is_empty() {
            hard_deadline
        } else {
            early_deadline
        };
        match timeout_at(deadline, stream.next()).await {
            Ok(Some(addr)) => {
                if !out.contains(&addr) {
                    out.push(addr);
                    if out.len() >= EARLY_PEER_TARGET || Instant::now() >= early_deadline {
                        break;
                    }
                }
            }
            _ => break,
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{IpAddr, Ipv4Addr};

    fn addr(port: u16) -> SocketAddr {
        SocketAddr::new(IpAddr::V4(Ipv4Addr::new(198, 51, 100, (port % 250) as u8 + 1)), port)
    }

    #[tokio::test]
    async fn breaks_early_immediately_when_early_peer_target_is_reached() {
        let stream = futures_util::stream::iter((0..EARLY_PEER_TARGET).map(|i| addr(6000 + i as u16)))
            .chain(futures_util::stream::pending());
        let started = Instant::now();
        let peers = collect_seed_peers(stream, 40, Duration::from_secs(5)).await;
        let elapsed = started.elapsed();
        assert_eq!(peers.len(), EARLY_PEER_TARGET);
        assert!(
            elapsed < Duration::from_millis(EARLY_BURST_MS),
            "expected early break well before {EARLY_BURST_MS}ms, took {elapsed:?}"
        );
    }

    #[tokio::test]
    async fn breaks_at_early_deadline_when_some_but_fewer_than_target_peers_arrive() {
        let stream = futures_util::stream::iter([addr(7001), addr(7001), addr(7002)])
            .chain(futures_util::stream::pending());
        let started = Instant::now();
        let peers = collect_seed_peers(stream, 40, Duration::from_secs(5)).await;
        let elapsed = started.elapsed();
        assert_eq!(peers, vec![addr(7001), addr(7002)]);
        assert!(elapsed >= Duration::from_millis(EARLY_BURST_MS.saturating_sub(50)));
        assert!(elapsed < Duration::from_secs(2));
    }
}

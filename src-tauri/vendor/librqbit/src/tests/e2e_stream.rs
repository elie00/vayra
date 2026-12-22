use std::{net::Ipv4Addr, time::Duration};

use anyhow::Context;
use librqbit_core::magnet::Magnet;
use tempfile::TempDir;
use tokio::{io::AsyncReadExt, time::timeout};
use tracing::info;

use crate::{
    AddTorrent, CreateTorrentOptions, Session, create_torrent,
    spawn_utils::BlockingSpawner,
    tests::test_util::{TestPeerMetadata, setup_test_logging},
};

use super::test_util::create_default_random_dir_with_torrents;

// VAYRA: run the existing byte-for-byte stream test with large opening
// pieces too, delaying the first connection until a cold read is pending.
enum Start {
    Immediate,
    Cold,
    PausedMagnet,
}

async fn e2e_stream(size: usize, piece_length: u32, start: Start) -> anyhow::Result<()> {
    setup_test_logging();
    let files = create_default_random_dir_with_torrents(1, size, Some("test_e2e_stream"));
    let torrent = create_torrent(
        files.path(),
        CreateTorrentOptions {
            name: None,
            piece_length: Some(piece_length),
            ..Default::default()
        },
        &BlockingSpawner::new(1),
    )
    .await?;

    let orig_content = std::fs::read(files.path().join("0.data")).unwrap();
    let server_session = Session::new_with_opts(
        files.path().into(),
        crate::SessionOptions {
            dht: None,
            peer_id: Some(TestPeerMetadata::good().as_peer_id()),
            persistence: None,
            listen: Some(crate::listen::ListenerOptions {
                listen_addr: (Ipv4Addr::LOCALHOST, 0).into(),
                ..Default::default()
            }),
            ..Default::default()
        },
    )
    .await
    .context("error creating server session")?;

    info!("created server session");

    timeout(
        Duration::from_secs(5),
        server_session
            .add_torrent(
                AddTorrent::from_bytes(torrent.as_bytes()?),
                Some(crate::AddTorrentOptions {
                    paused: false,
                    output_folder: Some(files.path().to_str().unwrap().to_owned()),
                    overwrite: true,
                    ..Default::default()
                }),
            )
            .await?
            .into_handle()
            .unwrap()
            .wait_until_completed(),
    )
    .await?
    .context("error adding torrent")?;

    info!("server torrent was completed");

    let peer = server_session
        .listen_addr()
        .context("expected listen_addr to be set")?;

    let client_dir = TempDir::with_prefix("test_e2e_stream_client")?;

    let client_session = Session::new_with_opts(
        client_dir.path().into(),
        crate::SessionOptions {
            dht: None,
            persistence: None,
            peer_id: Some(TestPeerMetadata::good().as_peer_id()),
            ..Default::default()
        },
    )
    .await?;

    info!("created client session");

    let mut opts = crate::AddTorrentOptions::default();
    let magnet = Magnet::from_id20(torrent.info_hash(), Vec::new(), None).to_string();
    let source = if matches!(start, Start::PausedMagnet) {
        // The metadata stream is the only way to find the server. It will
        // be dropped on pause, so unpause has to reuse its contacts.
        opts.paused = true;
        opts.metadata_peers = Some(Box::pin(futures::stream::iter([peer, peer])));
        AddTorrent::from_url(&magnet)
    } else {
        opts.initial_peers = matches!(start, Start::Immediate).then_some(vec![peer]);
        AddTorrent::from_bytes(torrent.as_bytes()?)
    };
    let client_handle = client_session
        .add_torrent(source, Some(opts))
        .await?
        .into_handle()
        .unwrap();

    client_handle.wait_until_initialized().await?;
    if matches!(start, Start::PausedMagnet) {
        assert!(client_handle.is_paused());
        assert_eq!(client_handle.shared().options.initial_peers, [peer]);
        client_session.unpause(&client_handle).await?;
    }

    info!("client torrent initialized, starting stream");

    let mut stream = client_handle.clone().stream(0).await?;
    if matches!(start, Start::Cold) {
        let mut first = [0; 1];
        assert!(
            timeout(Duration::from_millis(25), stream.read(&mut first))
                .await
                .is_err()
        );
        let live = client_handle.live().unwrap();
        let zero = client_handle.with_metadata(|m| m.lengths().validate_piece_index(0).unwrap())?;
        assert!(live.lock_read("test").get_pieces()?.is_opening(zero));
        live.add_peer_if_not_seen(peer)?;
    }
    let mut buf = Vec::<u8>::with_capacity(size);
    stream.read_to_end(&mut buf).await?;

    if buf != orig_content {
        panic!("contents differ")
    }

    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn test_e2e_stream() -> anyhow::Result<()> {
    timeout(
        Duration::from_secs(10),
        e2e_stream(8192, 1024, Start::Immediate),
    )
    .await?
}

#[tokio::test(flavor = "multi_thread")]
async fn test_e2e_stream_paused_magnet() -> anyhow::Result<()> {
    timeout(
        Duration::from_secs(10),
        e2e_stream(8192, 1024, Start::PausedMagnet),
    )
    .await?
}

#[tokio::test(flavor = "multi_thread")]
async fn test_e2e_stream_cold_opening() -> anyhow::Result<()> {
    timeout(
        Duration::from_secs(30),
        e2e_stream(32 * 1024 * 1024 + 123, 1024 * 1024, Start::Cold),
    )
    .await?
}

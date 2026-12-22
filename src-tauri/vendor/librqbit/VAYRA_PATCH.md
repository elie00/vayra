# VAYRA streaming changes

Upstream is [librqbit 9.0.1](https://github.com/ikatson/rqbit/tree/a499d2f243d124e144aef137afe7cb304a6e3f36/crates/librqbit) from crates.io, under Apache-2.0. The source, manifests, build script, examples and test fixtures come from the published crate. The optional web UI is unused and omitted. This copy uses the same copyright notice as the sibling rqbit crates.

The local patch is needed because the upstream public streaming API can order pieces but cannot distribute requests within a piece. Revisit this patch when upgrading rqbit.

## Magnet discovery

The optional `metadata_peers` stream lets a second DHT lookup supply contacts to the same magnet resolver as the trackers and primary DHT. A magnet added paused would normally drop that stream before file selection. For a public torrent the session retains up to 40 distinct contacts in memory, starting with the peer that supplied valid metadata. Unpausing still performs normal peer discovery. The extra stream and addresses are never serialized. The paused-magnet loopback test uses this stream as the only source of peers and checks the full downloaded content.

## Opening large videos

On a cache miss at the start or in the last 8 MiB, the stream promotes the first and last pieces of the selected file. The offset is relative to the file within the torrent. Only files of at least 32 MiB with piece sizes of 1–16 MiB qualify. Cached pieces and pieces already owned by a peer keep their existing state.

The torrent reserves up to four pieces for shared work. On a cold start this includes up to two following pieces to keep playback running, limited to 16 MiB of extra read-ahead. New peers get four requests at a time. Peers that have returned data get progressively larger windows up to 80 blocks, subject to the normal request window and rate limits. Once the piece has no free blocks, peers that have delivered at least four blocks may retry a missing block after 100 ms. Other peers wait at least 500 ms. The delay doubles after each retry up to two seconds. Once 7/8 of the blocks are claimed, peers with at least 32 deliveries may halve the first three retry delays to 50, 100 and 200 ms. The scheduler skips the contiguous prefix of already claimed blocks, even when replies arrive out of order. All replies go through the existing per-peer request checks. The first accepted reply claims its disk write under the torrent lock. Normal whole-piece verification still controls availability to readers. Disconnects free unclaimed requests and pausing returns incomplete pieces to the queue.

Outgoing TCP uses TCP_NODELAY for small startup messages. The writer groups up to 64 consecutive queued block requests in a single write. It never waits to fill a batch and preserves the order of other messages.

From the repository root, run the focused scheduler and loopback tests with

```sh
cargo test --manifest-path src-tauri/vendor/librqbit/Cargo.toml --target-dir src-tauri/target --lib --no-default-features --features rust-tls -- piece_tracker test_e2e_stream
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib
```

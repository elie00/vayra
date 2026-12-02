// Broker core: the SOLE authority for rooms, members, roles, monotone rev,
// snapshot retention and fan-out. No tauri, no media bytes.
//
// Concurrency model: a single shared `Shared` guarded by an async Mutex holds
// all room state and per-client outbound senders. Each accepted connection runs
// a read task that mutates `Shared` and pushes BrokerMsg into peers' mpsc
// channels; a matching write task drains that channel to the socket (JSONL).

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use tokio::sync::{mpsc, Mutex};

use crate::protocol::{BrokerMsg, PlaybackCommand, PlaybackState, Role, RoomId, RoomMember};

/// Bounded outbound channel capacity per connected client.
pub const OUTBOUND_CHANNEL_CAPACITY: usize = 256;

/// Monotonic wall-clock-ish counter for deterministic join ordering in tests
/// and stable oldest-member re-election independent of system clock skew.
static JOIN_SEQ: AtomicU64 = AtomicU64::new(1);

fn next_join_seq() -> u64 {
    JOIN_SEQ.fetch_add(1, Ordering::SeqCst)
}

fn serialize_jsonl(msg: &BrokerMsg) -> Option<String> {
    let mut line = serde_json::to_string(msg).ok()?;
    line.push('\n');
    Some(line)
}

#[derive(Clone)]
pub enum OutboundSink {
    Msg(mpsc::Sender<BrokerMsg>),
    Framed(mpsc::Sender<Arc<String>>),
}

impl OutboundSink {
    #[inline]
    fn try_send_owned(&self, msg: BrokerMsg) {
        match self {
            OutboundSink::Msg(tx) => {
                let _ = tx.try_send(msg);
            }
            OutboundSink::Framed(tx) => {
                if let Some(line) = serialize_jsonl(&msg) {
                    let _ = tx.try_send(Arc::new(line));
                }
            }
        }
    }
}

fn fanout_to_members(
    clients: &HashMap<String, Client>,
    members: &[String],
    exclude: Option<&str>,
    msg: BrokerMsg,
) {
    let mut framed_payload: Option<Arc<String>> = None;
    let mut msg_recipients: usize = 0;

    for mid in members {
        if exclude == Some(mid.as_str()) {
            continue;
        }
        if let Some(c) = clients.get(mid) {
            match &c.sink {
                OutboundSink::Framed(tx) => {
                    let frame = framed_payload.get_or_insert_with(|| {
                        Arc::new(serialize_jsonl(&msg).unwrap_or_default())
                    });
                    if !frame.is_empty() {
                        let _ = tx.try_send(Arc::clone(frame));
                    }
                }
                OutboundSink::Msg(_) => {
                    msg_recipients += 1;
                }
            }
        }
    }

    if msg_recipients > 0 {
        for mid in members {
            if exclude == Some(mid.as_str()) {
                continue;
            }
            if let Some(c) = clients.get(mid) {
                if let OutboundSink::Msg(tx) = &c.sink {
                    let _ = tx.try_send(msg.clone());
                }
            }
        }
    }
}

/// A connected client: its outbound channel + which room/identity it holds.
pub struct Client {
    pub client_id: String,
    pub name: String,
    pub room: Option<RoomId>,
    /// Broker-assigned join order; lowest = oldest (host re-election key).
    pub join_seq: u64,
    pub joined_at_ms: f64,
    pub sink: OutboundSink,
}

pub struct Room {
    pub host: Option<String>, // clientId of host
    pub rev: u64,             // monotone; ++ on each accepted cmd/state
    pub snapshot: Option<PlaybackState>,
    pub members: Vec<String>, // clientIds, in join order
}

impl Room {
    fn new(_id: RoomId) -> Self {
        Self {
            host: None,
            rev: 0,
            snapshot: None,
            members: Vec::new(),
        }
    }

    fn bump_rev(&mut self) -> u64 {
        self.rev += 1;
        self.rev
    }
}

#[derive(Default)]
pub struct State {
    pub clients: HashMap<String, Client>, // keyed by clientId
    pub rooms: HashMap<RoomId, Room>,
}

/// Shared broker state, cheaply cloneable via Arc for each connection task.
#[derive(Clone)]
pub struct Shared {
    pub state: Arc<Mutex<State>>,
    /// Notified whenever the number of connected clients changes, so the
    /// idle-exit watchdog can re-evaluate promptly.
    pub activity: Arc<tokio::sync::Notify>,
}

impl Shared {
    pub fn new() -> Self {
        Self {
            state: Arc::new(Mutex::new(State::default())),
            activity: Arc::new(tokio::sync::Notify::new()),
        }
    }

    pub async fn client_count(&self) -> usize {
        self.state.lock().await.clients.len()
    }

    /// Register a freshly accepted connection. Returns its assigned join_seq.
    pub async fn register(
        &self,
        client_id: String,
        tx: mpsc::Sender<BrokerMsg>,
    ) -> u64 {
        self.register_sink(client_id, OutboundSink::Msg(tx)).await
    }

    /// Register a freshly accepted connection with a pre-serialized JSONL sink.
    pub async fn register_framed(
        &self,
        client_id: String,
        tx: mpsc::Sender<Arc<String>>,
    ) -> u64 {
        self.register_sink(client_id, OutboundSink::Framed(tx)).await
    }

    async fn register_sink(&self, client_id: String, sink: OutboundSink) -> u64 {
        let seq = next_join_seq();
        let mut st = self.state.lock().await;
        st.clients.insert(
            client_id.clone(),
            Client {
                client_id,
                name: String::new(),
                room: None,
                join_seq: seq,
                joined_at_ms: seq as f64,
                sink,
            },
        );
        drop(st);
        self.activity.notify_waiters();
        seq
    }

    /// Re-key a connection from its placeholder id to the real clientId sent in
    /// JOIN. Preserves the outbound channel and join order. Idempotent if the
    /// key already matches. Rejects hijacking an already-active `client_id` slot.
    pub async fn rekey_client(&self, from: &str, to: &str) -> bool {
        if from == to {
            return true;
        }
        let mut st = self.state.lock().await;
        if to.is_empty() || st.clients.contains_key(to) {
            self.send_error(&st, from, "client_id_in_use", "clientId is already active");
            return false;
        }
        if let Some(mut client) = st.clients.remove(from) {
            client.client_id = to.to_string();
            st.clients.insert(to.to_string(), client);
            return true;
        }
        false
    }

    /// A JOIN: leave any previous room first, attach client to the target room,
    /// elect host atomically if first, reply welcome, and broadcast member-joined
    /// to existing peers.
    pub async fn handle_join(&self, client_id: &str, room_id: &str, name: String) {
        let mut st = self.state.lock().await;

        let Some(prev_room) = st.clients.get(client_id).map(|c| c.room.clone()) else {
            return;
        };
        if let Some(prev) = prev_room {
            if prev != room_id {
                self.remove_from_room(&mut st, client_id, &prev);
            }
        }

        // Update the client's identity/room.
        let (join_seq, joined_at_ms) = {
            let Some(c) = st.clients.get_mut(client_id) else {
                return;
            };
            c.name = name.clone();
            c.room = Some(room_id.to_string());
            (c.join_seq, c.joined_at_ms)
        };

        // Room created on first join; first joiner becomes host atomically
        // (whole op under the single state lock).
        let room = st
            .rooms
            .entry(room_id.to_string())
            .or_insert_with(|| Room::new(room_id.to_string()));
        let newly_added = !room.members.iter().any(|m| m == client_id);
        if newly_added {
            room.members.push(client_id.to_string());
        }
        let is_host = if room.host.is_none() {
            room.host = Some(client_id.to_string());
            true
        } else {
            room.host.as_deref() == Some(client_id)
        };
        let rev = room.rev;
        let snapshot = room.snapshot.clone();
        let member_ids = room.members.clone();
        let host_id = room.host.clone();

        // Build the members list (needs client metadata → borrow clients).
        let members = self.members_of(&st, &member_ids, host_id.as_deref());

        let welcome = BrokerMsg::Welcome {
            room: room_id.to_string(),
            client_id: client_id.to_string(),
            role: if is_host { Role::Host } else { Role::Guest },
            rev,
            snapshot,
            members: members.clone(),
        };

        // Send welcome to the joiner.
        if let Some(c) = st.clients.get(client_id) {
            c.sink.try_send_owned(welcome);
        }

        // Broadcast member-joined to everyone else in the room when newly added.
        let _ = join_seq; // ordering already reflected in members list
        if newly_added {
            let joined_member = RoomMember {
                client_id: client_id.to_string(),
                name,
                is_host,
                joined_at_ms,
            };
            fanout_to_members(
                &st.clients,
                &member_ids,
                Some(client_id),
                BrokerMsg::MemberJoined {
                    room: room_id.to_string(),
                    member: joined_member,
                },
            );
        }
        drop(st);
        self.activity.notify_waiters();
    }

    /// Host-only playback command: stamp rev, fan out to all EXCEPT the author.
    pub async fn handle_cmd(&self, client_id: &str, room_id: &str, mut cmd: PlaybackCommand) {
        let mut st = self.state.lock().await;
        let State { clients, rooms } = &mut *st;
        let Some(room) = rooms.get_mut(room_id) else {
            send_error_to(clients, client_id, "no_room", "room does not exist");
            return;
        };
        if !room.members.iter().any(|m| m == client_id) {
            send_error_to(clients, client_id, "not_in_room", "client is not a member of the room");
            return;
        }
        if room.host.as_deref() != Some(client_id) {
            send_error_to(clients, client_id, "not_host", "host-only command");
            return;
        }
        let author = cmd.author().to_string();
        let rev = room.bump_rev();
        cmd.set_rev(rev);
        fanout_to_members(
            clients,
            &room.members,
            Some(&author),
            BrokerMsg::Cmd {
                room: room_id.to_string(),
                cmd,
            },
        );
    }

    /// Host-only state heartbeat/snapshot: require membership + host role, stamp rev,
    /// retain as snapshot, fan out to all EXCEPT the author (state.updatedBy).
    pub async fn handle_state(&self, client_id: &str, room_id: &str, mut state: PlaybackState) {
        let mut st = self.state.lock().await;
        let State { clients, rooms } = &mut *st;
        let Some(room) = rooms.get_mut(room_id) else {
            send_error_to(clients, client_id, "no_room", "room does not exist");
            return;
        };
        if !room.members.iter().any(|m| m == client_id) {
            send_error_to(clients, client_id, "not_in_room", "client is not a member of the room");
            return;
        }
        if room.host.as_deref() != Some(client_id) {
            send_error_to(clients, client_id, "not_host", "host-only state update");
            return;
        }
        let rev = room.bump_rev();
        state.rev = rev;
        room.snapshot = Some(state.clone());
        let author = state.updated_by.clone();
        fanout_to_members(
            clients,
            &room.members,
            Some(&author),
            BrokerMsg::State {
                room: room_id.to_string(),
                state,
                rev,
            },
        );
    }

    /// A LEAVE or disconnect: remove from room, re-elect host if needed,
    /// broadcast member-left / host-changed, drop room when empty.
    pub async fn handle_leave(&self, client_id: &str) {
        let mut st = self.state.lock().await;

        if let Some(room_id) = st.clients.get(client_id).and_then(|c| c.room.clone()) {
            self.remove_from_room(&mut st, client_id, &room_id);
        }

        st.clients.remove(client_id);
        drop(st);
        self.activity.notify_waiters();
    }

    // --- helpers ---------------------------------------------------------

    fn remove_from_room(&self, st: &mut State, client_id: &str, room_id: &str) {
        let State { clients, rooms } = st;
        let Some(room) = rooms.get_mut(room_id) else {
            if let Some(c) = clients.get_mut(client_id) {
                if c.room.as_deref() == Some(room_id) {
                    c.room = None;
                }
            }
            return;
        };
        room.members.retain(|m| m != client_id);
        let was_host = room.host.as_deref() == Some(client_id);

        // Re-elect the OLDEST remaining member (lowest join_seq).
        let mut new_host: Option<String> = None;
        if was_host {
            room.host = None;
            let oldest = room
                .members
                .iter()
                .filter_map(|mid| clients.get(mid).map(|c| (c.join_seq, mid.clone())))
                .min_by_key(|(seq, _)| *seq)
                .map(|(_, mid)| mid);
            if let Some(h) = oldest {
                room.host = Some(h.clone());
                new_host = Some(h);
            }
        }

        let leaving_payload = clients.get(client_id).map(|c| RoomMember {
            client_id: c.client_id.clone(),
            name: c.name.clone(),
            is_host: false,
            joined_at_ms: c.joined_at_ms,
        });

        if let Some(c) = clients.get_mut(client_id) {
            if c.room.as_deref() == Some(room_id) {
                c.room = None;
            }
        }

        // Broadcast member-left to remaining members.
        if let Some(member) = leaving_payload {
            fanout_to_members(
                clients,
                &room.members,
                None,
                BrokerMsg::MemberLeft {
                    room: room_id.to_string(),
                    member,
                },
            );
        }

        // Broadcast host-changed (rev continuity: rev is untouched by election).
        if let Some(host_id) = new_host {
            fanout_to_members(
                clients,
                &room.members,
                None,
                BrokerMsg::HostChanged {
                    room: room_id.to_string(),
                    host_client_id: host_id,
                },
            );
        }

        // Drop room + snapshot when the last client leaves.
        if room.members.is_empty() {
            rooms.remove(room_id);
        }
    }

    fn members_of(
        &self,
        st: &State,
        ids: &[String],
        host_id: Option<&str>,
    ) -> Vec<RoomMember> {
        ids.iter()
            .filter_map(|id| st.clients.get(id))
            .map(|c| RoomMember {
                client_id: c.client_id.clone(),
                name: c.name.clone(),
                is_host: host_id == Some(c.client_id.as_str()),
                joined_at_ms: c.joined_at_ms,
            })
            .collect()
    }

    fn send_error(&self, st: &State, client_id: &str, code: &str, message: &str) {
        send_error_to(&st.clients, client_id, code, message);
    }
}

fn send_error_to(clients: &HashMap<String, Client>, client_id: &str, code: &str, message: &str) {
    if let Some(c) = clients.get(client_id) {
        c.sink.try_send_owned(BrokerMsg::Error {
            code: code.to_string(),
            message: message.to_string(),
        });
    }
}

impl Default for Shared {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::PlaybackState;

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
            host_client_id: updated_by.to_string(),
        }
    }

    #[tokio::test]
    async fn handle_state_requires_room_membership_and_host_role() {
        let shared = Shared::new();
        let (tx_host, mut rx_host) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);
        let (tx_guest, mut rx_guest) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);
        let (tx_outsider, mut rx_outsider) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);

        shared.register("host".into(), tx_host).await;
        shared.register("guest".into(), tx_guest).await;
        shared.register("outsider".into(), tx_outsider).await;

        shared.handle_join("host", "room1", "Host".into()).await;
        shared.handle_join("guest", "room1", "Guest".into()).await;
        let _ = rx_host.try_recv(); // Welcome
        let _ = rx_host.try_recv(); // MemberJoined
        let _ = rx_guest.try_recv(); // Welcome

        // Outsider (not a member) is rejected.
        shared
            .handle_state("outsider", "room1", sample_state("outsider", 10.0))
            .await;
        match rx_outsider.try_recv().unwrap() {
            BrokerMsg::Error { code, .. } => assert_eq!(code, "not_in_room"),
            other => panic!("expected not_in_room error, got {other:?}"),
        }

        // Guest (member, not host) is rejected.
        shared
            .handle_state("guest", "room1", sample_state("guest", 20.0))
            .await;
        match rx_guest.try_recv().unwrap() {
            BrokerMsg::Error { code, .. } => assert_eq!(code, "not_host"),
            other => panic!("expected not_host error, got {other:?}"),
        }

        // Host succeeds, advances rev, and fans out to guest.
        shared
            .handle_state("host", "room1", sample_state("host", 30.0))
            .await;
        match rx_guest.try_recv().unwrap() {
            BrokerMsg::State { rev, state, .. } => {
                assert_eq!(rev, 1);
                assert_eq!(state.position_sec, 30.0);
            }
            other => panic!("expected State broadcast, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn rekey_client_rejects_hijacking_active_client_id() {
        let shared = Shared::new();
        let (tx_real, mut rx_real) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);
        let (tx_attacker, mut rx_attacker) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);

        shared.register("c1".into(), tx_real).await;
        shared.handle_join("c1", "room1", "Alice".into()).await;
        let _ = rx_real.try_recv(); // Welcome

        shared.register("conn-temp".into(), tx_attacker).await;
        assert!(!shared.rekey_client("conn-temp", "c1").await);

        match rx_attacker.try_recv().unwrap() {
            BrokerMsg::Error { code, .. } => assert_eq!(code, "client_id_in_use"),
            other => panic!("expected client_id_in_use error, got {other:?}"),
        }

        // Real client c1 still owns its slot and channel.
        let st = shared.state.lock().await;
        assert!(st.clients.contains_key("c1"));
        assert!(st.clients.contains_key("conn-temp"));
        assert_eq!(st.clients["c1"].name, "Alice");
    }

    #[tokio::test]
    async fn handle_join_leaves_previous_room_before_joining_new_room() {
        let shared = Shared::new();
        let (tx1, mut rx1) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);
        let (tx2, mut rx2) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);

        shared.register("c1".into(), tx1).await;
        shared.register("c2".into(), tx2).await;

        shared.handle_join("c1", "room-a", "Alice".into()).await;
        shared.handle_join("c2", "room-a", "Bob".into()).await;
        let _ = rx1.try_recv(); // Welcome
        let _ = rx1.try_recv(); // MemberJoined
        let _ = rx2.try_recv(); // Welcome

        // c1 (host of room-a) joins room-b without sending explicit Leave.
        shared.handle_join("c1", "room-b", "Alice".into()).await;

        // c2 must receive MemberLeft and HostChanged in room-a.
        match rx2.try_recv().unwrap() {
            BrokerMsg::MemberLeft { room, member } => {
                assert_eq!(room, "room-a");
                assert_eq!(member.client_id, "c1");
            }
            other => panic!("expected MemberLeft, got {other:?}"),
        }
        match rx2.try_recv().unwrap() {
            BrokerMsg::HostChanged {
                room,
                host_client_id,
            } => {
                assert_eq!(room, "room-a");
                assert_eq!(host_client_id, "c2");
            }
            other => panic!("expected HostChanged, got {other:?}"),
        }

        let st = shared.state.lock().await;
        let room_a = &st.rooms["room-a"];
        assert_eq!(room_a.members, vec!["c2"]);
        assert_eq!(room_a.host.as_deref(), Some("c2"));
        let room_b = &st.rooms["room-b"];
        assert_eq!(room_b.members, vec!["c1"]);
        assert_eq!(room_b.host.as_deref(), Some("c1"));
    }

    #[tokio::test]
    async fn slow_client_bounded_channel_drops_without_blocking_others() {
        let shared = Shared::new();
        let (tx_host, _rx_host) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);
        let (tx_slow, _rx_slow) = mpsc::channel(1);
        let (tx_fast, mut rx_fast) = mpsc::channel(OUTBOUND_CHANNEL_CAPACITY);

        shared.register("host".into(), tx_host).await;
        shared.register("slow".into(), tx_slow).await;
        shared.register("fast".into(), tx_fast).await;

        shared.handle_join("host", "r", "Host".into()).await;
        shared.handle_join("slow", "r", "Slow".into()).await;
        shared.handle_join("fast", "r", "Fast".into()).await;
        while rx_fast.try_recv().is_ok() {}

        // Flood more states than slow's capacity=1; fan-out must never block.
        for i in 1..=10 {
            shared
                .handle_state("host", "r", sample_state("host", i as f64))
                .await;
        }
        let mut received = 0;
        while rx_fast.try_recv().is_ok() {
            received += 1;
        }
        assert_eq!(received, 10);
    }
}

import { invoke } from "@tauri-apps/api/core";
import { loadInstalled } from "@/lib/addon-store";
import type { PlayerSnapshot } from "@/lib/player/bridge";
import type { ConnectChange } from "./history";

// VAYRA Connect, Mac side: the Rust server (src-tauri/src/connect.rs) holds the
// phones' sockets; the front publishes the player's state and runs the commands.

export const CONNECT_COMMAND_EVENT = "vayra:connect-command";

export type ConnectInfo = { pairingUrl: string; address: string; name: string };
export type ConnectedPhone = { deviceId: string; name: string; platform: string };
export type ConnectStatus = { running: boolean; phones: ConnectedPhone[] };
export type ConnectFirewall = "open" | "blocks-all" | "blocked" | "managed" | "no-rule" | null;

export type ConnectMeta = { id: string; type: "movie" | "series"; name: string; poster?: string };
export type ConnectEpisode = { season: number; episode: number };

/** What a phone asked for, already rebuilt from known fields by the server. */
export type ConnectCommand =
  | { type: "command"; action: "play" | "pause" | "toggle" | "stop" }
  | { type: "command"; action: "seek"; position: number }
  | { type: "command"; action: "skip"; seconds: number }
  | { type: "command"; action: "volume"; level: number }
  | { type: "load"; meta: ConnectMeta; episode?: ConnectEpisode; startSec?: number }
  | { type: "history"; history: ConnectChange[] };

export type ConnectState = {
  status: PlayerSnapshot["status"];
  positionSec: number;
  durationSec: number;
  rate: number;
  volume: number;
  muted: boolean;
  title: string;
  meta: ConnectMeta;
  episode?: ConnectEpisode;
  /** When `positionSec` was read, so phones can extrapolate while it plays. */
  at: number;
};

/** An addon a paired phone may import: its name and install address. */
export type ConnectAddon = { name: string; transportUrl: string };

/**
 * Hands this Mac's installed addons to paired phones. The server seals them
 * with the pairing secret, as their addresses often carry a debrid key.
 */
export function publishInstalledAddons(): Promise<unknown> {
  const addons: ConnectAddon[] = loadInstalled().map((a) => ({ name: a.manifest?.name ?? a.id, transportUrl: a.transportUrl }));
  return invoke("connect_publish_addons", { addons });
}

export const startConnect = () => invoke<ConnectInfo>("connect_start");
export const rotateConnect = () => invoke<ConnectInfo>("connect_rotate");
export const connectStatus = () => invoke<ConnectStatus>("connect_status");
export const revokeConnectPhone = (deviceId: string) =>
  invoke<boolean>("connect_revoke_phone", { deviceId });
export const connectFirewall = () => invoke<ConnectFirewall>("connect_firewall");

export async function onConnectCommand(handler: (command: ConnectCommand) => void): Promise<() => void> {
  const { listen } = await import("@tauri-apps/api/event");
  return listen<ConnectCommand>(CONNECT_COMMAND_EVENT, (e) => handler(e.payload));
}

const DRIFT_SEC = 1.5;

type Send = (state: ConnectState | null) => Promise<unknown>;
type Media = { title: string; meta: ConnectMeta; episode?: ConnectEpisode };

/**
 * Publishes the player's state to paired phones when playback starts, stops,
 * seeks, changes speed, volume or title; phones extrapolate in between.
 */
export function createConnectPublisher(
  send: Send = (state) => invoke("connect_publish", { state }),
) {
  let sent: ConnectState | null = null;

  return {
    update(snap: PlayerSnapshot, media: Media, now = Date.now()) {
      if (snap.status === "idle") return;
      const state: ConnectState = {
        status: snap.status,
        positionSec: snap.positionSec,
        durationSec: snap.durationSec,
        rate: snap.rate,
        volume: snap.volume,
        muted: snap.muted,
        ...media,
        at: now,
      };
      if (sent && sameShape(sent, state)) {
        const playing = sent.status === "playing";
        const expected = sent.positionSec + (playing ? ((now - sent.at) / 1000) * sent.rate : 0);
        if (Math.abs(state.positionSec - expected) <= DRIFT_SEC) return;
      }
      sent = state;
      void send(state).catch(() => { /* Server stopped: no phone left to tell. */ });
    },
    clear() {
      if (!sent) return;
      sent = null;
      void send(null).catch(() => { /* Server stopped: no phone left to tell. */ });
    },
  };
}

function sameShape(a: ConnectState, b: ConnectState): boolean {
  return (
    a.status === b.status &&
    a.durationSec === b.durationSec &&
    a.rate === b.rate &&
    a.volume === b.volume &&
    a.muted === b.muted &&
    a.title === b.title &&
    a.meta.id === b.meta.id &&
    a.episode?.season === b.episode?.season &&
    a.episode?.episode === b.episode?.episode
  );
}

// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerSnapshot } from "./bridge";
import type { PlayerSrc } from "@/lib/view";
import { classifyPlayerError } from "./error-classify";
import { clearDeadStreams, isStreamDead } from "@/lib/dead-streams";

const hlsState = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => void>(),
  recoverMediaError: vi.fn(),
  destroy: vi.fn(),
}));

const tauriMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  onResized: vi.fn(),
  onMoved: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: tauriMocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: tauriMocks.listen }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onResized: tauriMocks.onResized,
    onMoved: tauriMocks.onMoved,
  }),
}));
vi.mock("@/lib/app-feedback", () => ({ emitAppFeedback: vi.fn() }));
vi.mock("@/lib/i18n", () => ({ t: (s: string) => s }));
vi.mock("hls.js", () => {
  class MockHls {
    static isSupported = () => true;
    static Events = {
      AUDIO_TRACKS_UPDATED: "hlsAudioTracksUpdated",
      AUDIO_TRACK_SWITCHED: "hlsAudioTrackSwitched",
      ERROR: "hlsError",
    };
    static ErrorTypes = {
      NETWORK_ERROR: "networkError",
      MEDIA_ERROR: "mediaError",
      OTHER_ERROR: "otherError",
    };
    audioTracks: unknown[] = [];
    audioTrack = 0;
    loadSource = vi.fn();
    attachMedia = vi.fn();
    recoverMediaError = hlsState.recoverMediaError;
    destroy = hlsState.destroy;
    on(ev: string, fn: (...args: unknown[]) => void) {
      hlsState.handlers.set(ev, fn);
    }
  }
  return { default: MockHls };
});
vi.mock("mpegts.js", () => ({
  default: { isSupported: () => false, Events: { ERROR: "error" }, createPlayer: vi.fn() },
}));
vi.mock("@/lib/player/playback-clock", () => ({
  getPlaybackBuffered: () => 0,
  getPlaybackPosition: () => 0,
  usePlaybackFlag: () => false,
}));
vi.mock("@/lib/picker-cache", () => ({ clearOnePickerCache: vi.fn() }));
vi.mock("@/lib/streams/resolve", () => ({ resolveViaDebrids: vi.fn() }));
vi.mock("@/lib/stream-proxy", () => ({ hasNativeStreamProxy: () => false, registerStreamProxy: vi.fn() }));
vi.mock("@/lib/stremio-server", () => ({ buildTranscodedUrl: vi.fn(), probeStremioServer: vi.fn() }));

import { createMpvBridge } from "./mpv";
import { createExoBridge } from "./exo/bridge";
import { createHtml5Bridge } from "./html5/bridge";
import { useStubDetection } from "@/views/player/hooks/use-stub-detection";
import { useAutoRetry } from "@/views/player/hooks/use-auto-retry";

let mpvEvent: (payload: Record<string, unknown>) => void = () => {};

beforeEach(() => {
  clearDeadStreams();
  hlsState.handlers.clear();
  hlsState.recoverMediaError.mockReset();
  hlsState.destroy.mockReset();
  tauriMocks.invoke.mockReset().mockResolvedValue(undefined);
  tauriMocks.onResized.mockReset().mockResolvedValue(() => {});
  tauriMocks.onMoved.mockReset().mockResolvedValue(() => {});
  tauriMocks.listen.mockImplementation(async (name, listener) => {
    if (name === "mpv://event") mpvEvent = (payload) => listener({ payload });
    return () => {};
  });
});

afterEach(() => {
  delete window.HarborExo;
  delete window.__HARBOR_EXO_EVENT__;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("P1-A1 error taxonomy across mpv, ExoPlayer, and HLS.js", () => {
  it("classifies network, codec, decode, and source error details", () => {
    expect(classifyPlayerError("HttpDataSourceException: HTTP 503 Service Unavailable")).toBe("network");
    expect(classifyPlayerError("MediaCodecVideoRenderer: failed to initialize decoder")).toBe("codec");
    expect(classifyPlayerError("Corrupt bitstream packet while decoding frame")).toBe("decode");
    expect(classifyPlayerError("Cannot open input file: no such file")).toBe("source");
    expect(classifyPlayerError("", "unknown")).toBe("unknown");
  });

  it("classifies mpv end-file errors from preceding error logs and ignores stale mpv_start", async () => {
    const bridge = createMpvBridge({ anime4k: false, hdrToSdr: true, embed: true });
    let snap!: PlayerSnapshot;
    bridge.subscribe((s) => { snap = s; });

    let finishFirstStart!: () => void;
    let signalFirstStartReached!: () => void;
    const firstStartReached = new Promise<void>((r) => { signalFirstStartReached = r; });
    let startCalls = 0;
    tauriMocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "mpv_start") {
        startCalls++;
        if (startCalls === 1) {
          signalFirstStartReached();
          await new Promise<void>((r) => { finishFirstStart = r; });
        }
      }
      return undefined;
    });

    const first = bridge.load({ url: "https://example.invalid/old.mkv" });
    await firstStartReached;
    const second = bridge.load({ url: "https://example.invalid/new.mkv" });
    await second;
    tauriMocks.invoke.mockClear();
    finishFirstStart();
    await first;
    expect(tauriMocks.invoke).not.toHaveBeenCalledWith("mpv_set_property", { name: "sub-visibility", value: false });

    mpvEvent({ event: "log", prefix: "ffmpeg", level: "error", text: "HTTP error 403 Forbidden" });
    mpvEvent({ event: "end-file", reason: "error" });
    expect(snap.status).toBe("error");
    expect(snap.errorCode).toBe("network");
    expect(snap.errorMessage).toContain("403 Forbidden");

    mpvEvent({ event: "file-loaded" });
    mpvEvent({ event: "log", prefix: "vd", level: "fatal", text: "Unsupported codec av1" });
    mpvEvent({ event: "end-file", reason: "error" });
    expect(snap.errorCode).toBe("codec");
    bridge.destroy();
  });

  it("classifies ExoPlayer PlaybackException messages into network vs codec", () => {
    window.HarborExo = {
      init: vi.fn(() => "{}"),
      setVisible: vi.fn(() => "{}"),
      destroy: vi.fn(() => "{}"),
      getState: vi.fn(() => "{}"),
    };
    const bridge = createExoBridge();
    let snap!: PlayerSnapshot;
    bridge.subscribe((s) => { snap = s; });
    const host = document.createElement("div");
    bridge.attach(host);

    window.__HARBOR_EXO_EVENT__?.({
      type: "state",
      state: { error: "HttpDataSourceException: 502 Bad Gateway" },
    });
    expect(snap.status).toBe("error");
    expect(snap.errorCode).toBe("network");

    window.__HARBOR_EXO_EVENT__?.({
      type: "state",
      state: { error: "MediaCodecAudioRenderer decoder init failed" },
    });
    expect(snap.errorCode).toBe("codec");
    bridge.destroy();
  });

  it("handles fatal HLS.js MEDIA_ERROR (one-shot recover then error) and NETWORK_ERROR", async () => {
    const bridge = createHtml5Bridge();
    let snap!: PlayerSnapshot;
    bridge.subscribe((s) => { snap = s; });
    const host = document.createElement("div");
    bridge.attach(host);
    await bridge.load({ url: "https://cdn.example.invalid/live/master.m3u8" });

    const onError = hlsState.handlers.get("hlsError");
    expect(onError).toBeTypeOf("function");

    onError?.("hlsError", { fatal: true, type: "mediaError", details: "bufferAppendError" });
    expect(hlsState.recoverMediaError).toHaveBeenCalledTimes(1);
    expect(snap.status).not.toBe("error");

    onError?.("hlsError", { fatal: true, type: "mediaError", details: "bufferAppendError" });
    expect(snap.status).toBe("error");
    expect(snap.errorCode).toBe("codec");

    await bridge.load({ url: "https://cdn.example.invalid/live/second.m3u8" });
    const onError2 = hlsState.handlers.get("hlsError");
    onError2?.("hlsError", { fatal: true, type: "networkError", details: "manifestLoadError" });
    expect(snap.status).toBe("error");
    expect(snap.errorCode).toBe("network");
    bridge.destroy();
  });
});

describe("P1-A1 dead-stream scoping on stub detection and auto-retry", () => {
  it("preserves fileIdx on stub detection so sibling episodes in a season pack remain alive", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const onStub = vi.fn();
    const hash = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const src = {
      url: `http://127.0.0.1:11470/stream/${hash}/3`,
      meta: { id: "tt0141842", type: "series", name: "The Sopranos", runtime: "60 min" },
      title: "S01E04",
      streamRef: { infoHash: hash, fileIdx: 3, addonId: "torrentio", title: "Pack" },
    } as unknown as PlayerSrc;
    const snap = { status: "playing", durationSec: 25 } as PlayerSnapshot;
    function Probe() {
      useStubDetection({ src, snap, onStub, instantPlay: true });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Probe />));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    await act(async () => root.unmount());

    expect(onStub).toHaveBeenCalledTimes(1);
    expect(isStreamDead({ infoHash: hash, fileIdx: 3 })).toBe(true);
    expect(isStreamDead({ infoHash: hash, fileIdx: 4 })).toBe(false);
  });

  it("marks failing candidate dead with fileIdx when nextSource or auto-retry advances", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const openPicker = vi.fn();
    const hash = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    let triggerNext!: () => void;
    const src = {
      url: `http://127.0.0.1:11470/stream/${hash}/2`,
      meta: { id: "tt0141842", type: "series", name: "The Sopranos" },
      title: "S01E03",
      autoFired: true,
      attempt: 0,
      streamRef: { infoHash: hash, fileIdx: 2, addonId: "torrentio", title: "Pack" },
    } as unknown as PlayerSrc;

    function Probe() {
      const { nextSource } = useAutoRetry({
        bridgeRef: { current: null },
        src,
        snap: { status: "loading", errorCode: null, durationSec: 0, videoWidth: 0, videoHeight: 0 } as unknown as PlayerSnapshot,
        stremioServerTranscode: false,
        instantPlay: true,
        inRoom: false,
        debrids: [],
        selfFrameReadyRef: { current: false },
        openPicker,
        engineFailure: false,
        isP2pEngine: true,
        engineStats: null,
      });
      triggerNext = nextSource;
      return null;
    }

    const root = createRoot(document.createElement("div"));
    act(() => root.render(<Probe />));
    act(() => triggerNext());
    act(() => root.unmount());

    expect(openPicker).toHaveBeenCalledTimes(1);
    expect(isStreamDead({ infoHash: hash, fileIdx: 2 })).toBe(true);
    expect(isStreamDead({ infoHash: hash, fileIdx: 5 })).toBe(false);
  });
});

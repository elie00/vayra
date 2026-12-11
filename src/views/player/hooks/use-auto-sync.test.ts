// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerBridge, PlayerSnapshot, TrackInfo } from "@/lib/player/bridge";
import {
  resetAutoSyncState,
  triggerManualAutoSync,
  useAutoSyncState,
  type AutoSyncSnapshot,
} from "@/lib/player/auto-sync-state";
import type { Settings } from "@/lib/settings";
import type { SubCue } from "@/lib/subtitles/parser";
import type { PlayerSrc } from "@/lib/view";
import { useAutoSync } from "./use-auto-sync";

const mocks = vi.hoisted(() => ({
  estimateSubtitleOffset: vi.fn(),
  writeSubtitleTempFile: vi.fn(),
  fetchAndParse: vi.fn(),
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
  convertFileSrc: (p: string) => `asset://${p}`,
}));

vi.mock("@/lib/subtitles/auto-sync", () => ({
  estimateSubtitleOffset: (...args: unknown[]) => mocks.estimateSubtitleOffset(...args),
}));

vi.mock("@/lib/subtitles/temp-file", () => ({
  writeSubtitleTempFile: (...args: unknown[]) => mocks.writeSubtitleTempFile(...args),
}));

vi.mock("@/lib/subtitles/parser", () => ({
  parseSubtitle: () => SAMPLE_CUES,
  fetchAndParse: (...args: unknown[]) => mocks.fetchAndParse(...args),
}));

const SAMPLE_CUES: SubCue[] = [
  { start: 1, end: 2, text: "a" },
  { start: 3, end: 4, text: "b" },
  { start: 5, end: 6, text: "c" },
  { start: 7, end: 8, text: "d" },
];

function makeSnap(overrides: Partial<PlayerSnapshot> = {}): PlayerSnapshot {
  return {
    status: "playing",
    positionSec: 10,
    durationSec: 3600,
    bufferedSec: 0,
    buffering: false,
    volume: 1,
    muted: false,
    rate: 1,
    audioTracks: [],
    subtitleTracks: [],
    chapters: [],
    subDelaySec: 0,
    audioDelaySec: 0,
    subText: "",
    subStartSec: 0,
    audioNormalize: false,
    videoWidth: 1920,
    videoHeight: 1080,
    hdrGamma: "",
    errorMessage: null,
    errorCode: null,
    ...overrides,
  };
}

function makeBridge(cues: SubCue[] | null = SAMPLE_CUES): PlayerBridge {
  return {
    getSelectedTrackCues: vi.fn(() => cues),
    getSelectedTrackUrl: vi.fn(() => "https://example.invalid/sub.srt"),
    addSubtitle: vi.fn(async () => true),
    setSubDelay: vi.fn(),
  } as unknown as PlayerBridge;
}

let mountedRoot: Root | null = null;
let mountedHost: HTMLDivElement | null = null;
let latestHookStatus = "";
let latestStoreState: AutoSyncSnapshot | null = null;

function Harness(props: {
  bridge: PlayerBridge | null;
  src: PlayerSrc;
  snap: PlayerSnapshot;
  engine: "html5" | "mpv" | "exo";
  settings: Settings;
}) {
  const bridgeRef = { current: props.bridge };
  latestHookStatus = useAutoSync({
    bridgeRef,
    src: props.src,
    snap: props.snap,
    engine: props.engine,
    settings: props.settings,
  });
  latestStoreState = useAutoSyncState();
  return null;
}

function renderHarness(props: {
  bridge: PlayerBridge | null;
  src: PlayerSrc;
  snap: PlayerSnapshot;
  engine: "html5" | "mpv" | "exo";
  settings: Settings;
}) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  if (!mountedHost) {
    mountedHost = document.createElement("div");
    document.body.appendChild(mountedHost);
    mountedRoot = createRoot(mountedHost);
  }
  act(() => {
    mountedRoot?.render(createElement(Harness, props));
  });
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  resetAutoSyncState();
  mocks.invoke.mockReset();
  mocks.estimateSubtitleOffset.mockReset();
  mocks.writeSubtitleTempFile.mockReset();
  mocks.fetchAndParse.mockReset();
  mocks.writeSubtitleTempFile.mockResolvedValue("/tmp/synced.srt");
});

afterEach(() => {
  if (mountedRoot) {
    act(() => mountedRoot?.unmount());
    mountedRoot = null;
  }
  if (mountedHost) {
    mountedHost.remove();
    mountedHost = null;
  }
  resetAutoSyncState();
  vi.unstubAllGlobals();
});

const externalTrack: TrackInfo = {
  id: "ext-1",
  label: "English",
  lang: "en",
  kind: "subtitle",
  selected: true,
  external: true,
};

const embeddedTrack: TrackInfo = {
  id: "emb-1",
  label: "English",
  lang: "en",
  kind: "subtitle",
  selected: true,
  external: false,
};

const externalSrc: PlayerSrc = {
  url: "https://cdn.example.invalid/movie.mp4",
  title: "Movie",
  meta: { id: "tt1", name: "Movie", type: "movie" },
};

const loopbackSrc: PlayerSrc = {
  url: "http://127.0.0.1:11470/stream.mp4",
  title: "Movie",
  meta: { id: "tt1", name: "Movie", type: "movie" },
};

describe("useAutoSync", () => {
  const setup = (bridge: PlayerBridge, track = externalTrack, src = externalSrc) =>
    renderHarness({ bridge, src, snap: makeSnap({ subtitleTracks: [track] }), engine: "mpv", settings: { subtitleAutoSync: true } as Settings });

  it("keeps the existing delay if the engine refuses the corrected track", async () => {
    const bridge = makeBridge();
    vi.mocked(bridge.addSubtitle).mockResolvedValue(false);
    mocks.estimateSubtitleOffset.mockResolvedValue({ offsetSec: 1.4, ratio: 1 });
    setup(bridge);
    await flushMicrotasks();
    expect(latestHookStatus).toBe("error");
    expect(bridge.setSubDelay).not.toHaveBeenCalled();
  });

  it("extracts embedded cues when mpv has neither inline text nor a track URL", async () => {
    const bridge = makeBridge(null);
    vi.mocked(bridge.getSelectedTrackUrl).mockReturnValue(null);
    bridge.subscribe = listener => {
      listener(makeSnap({ subtitleTracks: [{ ...embeddedTrack, id: "first", selected: false }, embeddedTrack] }));
      return () => {};
    };
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    mocks.invoke.mockResolvedValue("embedded");
    mocks.estimateSubtitleOffset.mockResolvedValue({ offsetSec: 1.4, ratio: 1 });
    setup(bridge, embeddedTrack);
    act(() => { triggerManualAutoSync(); });
    await flushMicrotasks();
    expect(mocks.invoke).toHaveBeenCalledWith("subtitle_extract", expect.objectContaining({ streamIndex: 1 }));
    expect(latestHookStatus).toBe("synced");
  });

  it("does not apply pending output to the next movie on the same bridge", async () => {
    let finish!: (path: string) => void;
    mocks.writeSubtitleTempFile.mockReturnValue(new Promise<string>(resolve => { finish = resolve; }));
    mocks.estimateSubtitleOffset.mockResolvedValue({ offsetSec: 1.4, ratio: 1 });
    const bridge = makeBridge();
    setup(bridge);
    await flushMicrotasks();
    expect(mocks.writeSubtitleTempFile).toHaveBeenCalled();
    setup(bridge, embeddedTrack, loopbackSrc);
    finish("/tmp/old.srt");
    await flushMicrotasks();
    expect(bridge.addSubtitle).not.toHaveBeenCalled();
    expect(bridge.setSubDelay).not.toHaveBeenCalled();
  });

  it("invalidates pending output when the engine changes with the same media and track", async () => {
    const bridge = makeBridge();
    let finish!: (path: string) => void;
    mocks.writeSubtitleTempFile.mockReturnValue(new Promise<string>(resolve => { finish = resolve; }));
    mocks.estimateSubtitleOffset.mockResolvedValue({ offsetSec: 1.4, ratio: 1 });
    setup(bridge);
    await flushMicrotasks();
    renderHarness({
      bridge, src: externalSrc, engine: "html5", snap: makeSnap({ subtitleTracks: [externalTrack] }),
      settings: { subtitleAutoSync: true } as Settings,
    });
    finish("/tmp/stale.srt");
    await flushMicrotasks();
    expect(bridge.addSubtitle).not.toHaveBeenCalled();
    expect(latestStoreState?.canTrigger).toBe(false);
    expect(latestHookStatus).toBe("idle");
  });

  it("runs automatically for external subtitle on non-loopback mpv stream and updates store", async () => {
    mocks.estimateSubtitleOffset.mockResolvedValue({ offsetSec: 1.4, ratio: 1, confidence: 0.95 });
    const bridge = makeBridge();
    renderHarness({
      bridge,
      src: externalSrc,
      snap: makeSnap({ subtitleTracks: [externalTrack], durationSec: 5400 }),
      engine: "mpv",
      settings: { subtitleAutoSync: true } as Settings,
    });
    await flushMicrotasks();

    expect(mocks.estimateSubtitleOffset).toHaveBeenCalledTimes(1);
    expect(bridge.addSubtitle).toHaveBeenCalledWith("/tmp/synced.srt", undefined, "Synced (SRT)", true);
    expect(bridge.setSubDelay).toHaveBeenCalledWith(0);
    expect(latestHookStatus).toBe("synced");
    expect(latestStoreState).toEqual({
      status: "synced",
      canTrigger: true,
      offsetSec: 1.4,
      reason: null,
    });
  });

  it("skips auto mode on loopback URLs, but allows manual trigger on any selected track (including embedded)", async () => {
    mocks.estimateSubtitleOffset.mockResolvedValue({ offsetSec: -0.8, ratio: 1, confidence: 0.9 });
    const bridge = makeBridge();
    renderHarness({
      bridge,
      src: loopbackSrc,
      snap: makeSnap({ subtitleTracks: [embeddedTrack], durationSec: 3600 }),
      engine: "mpv",
      settings: { subtitleAutoSync: true } as Settings,
    });
    await flushMicrotasks();

    expect(mocks.estimateSubtitleOffset).not.toHaveBeenCalled();
    expect(latestStoreState?.canTrigger).toBe(true);
    expect(latestStoreState?.status).toBe("idle");

    act(() => {
      triggerManualAutoSync();
    });
    await flushMicrotasks();

    expect(mocks.estimateSubtitleOffset).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaUrl: "http://127.0.0.1:11470/stream.mp4",
        infoHash: null,
      }),
    );
    expect(latestStoreState).toEqual({
      status: "synced",
      canTrigger: true,
      offsetSec: -0.8,
      reason: null,
    });
  });

  it("sets offsetSec to 0 when track is already in sync", async () => {
    mocks.estimateSubtitleOffset.mockResolvedValue({ offsetSec: 0.1, ratio: 1.0005, confidence: 0.9 });
    const bridge = makeBridge();
    renderHarness({
      bridge,
      src: loopbackSrc,
      snap: makeSnap({ subtitleTracks: [externalTrack], durationSec: 3600 }),
      engine: "mpv",
      settings: { subtitleAutoSync: false } as Settings,
    });

    act(() => {
      triggerManualAutoSync();
    });
    await flushMicrotasks();

    expect(bridge.addSubtitle).not.toHaveBeenCalled();
    expect(latestStoreState).toEqual({
      status: "synced",
      canTrigger: true,
      offsetSec: 0,
      reason: null,
    });
  });

  it("transitions to declined when estimateSubtitleOffset returns null and error when it throws", async () => {
    mocks.estimateSubtitleOffset.mockResolvedValueOnce(null);
    const bridge = makeBridge();
    renderHarness({
      bridge,
      src: externalSrc,
      snap: makeSnap({ subtitleTracks: [externalTrack], durationSec: 3600 }),
      engine: "mpv",
      settings: { subtitleAutoSync: true } as Settings,
    });
    await flushMicrotasks();

    expect(latestStoreState?.status).toBe("declined");

    mocks.estimateSubtitleOffset.mockRejectedValueOnce(new Error("ffmpeg unavailable"));
    act(() => {
      triggerManualAutoSync();
    });
    await flushMicrotasks();

    expect(latestStoreState).toEqual({
      status: "error",
      canTrigger: true,
      offsetSec: null,
      reason: "ffmpeg unavailable",
    });
  });

  it("disables canTrigger on non-mpv engines and cleans up store on unmount", async () => {
    const bridge = makeBridge();
    renderHarness({
      bridge,
      src: externalSrc,
      snap: makeSnap({ subtitleTracks: [externalTrack], durationSec: 3600 }),
      engine: "exo",
      settings: { subtitleAutoSync: true } as Settings,
    });
    await flushMicrotasks();

    expect(latestStoreState?.canTrigger).toBe(false);
    expect(mocks.estimateSubtitleOffset).not.toHaveBeenCalled();

    renderHarness({
      bridge,
      src: externalSrc,
      snap: makeSnap({ subtitleTracks: [externalTrack], durationSec: 3600 }),
      engine: "mpv",
      settings: { subtitleAutoSync: false } as Settings,
    });
    expect(latestStoreState?.canTrigger).toBe(true);

    act(() => {
      mountedRoot?.unmount();
      mountedRoot = null;
    });
    // Triggering after unmount is a safe no-op and state was reset
    act(() => {
      triggerManualAutoSync();
    });
    expect(mocks.estimateSubtitleOffset).not.toHaveBeenCalled();

    // Mounting a fresh observer shows reset idle state
    function Observer() {
      latestStoreState = useAutoSyncState();
      return null;
    }
    const obsRoot = createRoot(document.createElement("div"));
    act(() => {
      obsRoot.render(createElement(Observer));
    });
    expect(latestStoreState).toEqual({
      status: "idle",
      canTrigger: false,
      offsetSec: null,
      reason: null,
    });
    act(() => {
      obsRoot.unmount();
    });
  });
});

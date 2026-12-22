// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptySnapshot, type PlayerBridge, type PlayerSnapshot } from "@/lib/player/bridge";
import { setPlaybackClock } from "@/lib/player/playback-clock";
import type { ScoredStream } from "@/lib/streams/types";
import type { PlayerSrc } from "@/lib/view";
import { usePlayerMedia } from "./use-player-media";
import { useStreamSwitcher } from "./use-stream-switcher";

const mocks = vi.hoisted(() => ({
  torrentEngineRemove: vi.fn(),
  scheduleTorrentRemoval: vi.fn(),
  cancelTorrentRemoval: vi.fn(),
  resolveStream: vi.fn(),
  savePlayback: vi.fn(),
  searchSubtitles: vi.fn(),
  lumaRecord: vi.fn(),
  lumaFlush: vi.fn(),
  hasNativeStreamProxy: vi.fn(() => false),
  registerStreamProxy: vi.fn(),
}));

vi.mock("@/lib/torrent/local-engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/torrent/local-engine")>();
  return {
    ...actual,
    torrentEngineRemove: (...args: unknown[]) => mocks.torrentEngineRemove(...args),
    scheduleTorrentRemoval: (...args: unknown[]) => mocks.scheduleTorrentRemoval(...args),
    cancelTorrentRemoval: (...args: unknown[]) => mocks.cancelTorrentRemoval(...args),
  };
});
vi.mock("@/lib/torrent/engine-cache", () => ({ markCachedFileWatched: vi.fn() }));
vi.mock("@/lib/streams/resolve", () => ({
  resolveStream: (...args: unknown[]) => mocks.resolveStream(...args),
}));
vi.mock("@/lib/stream-proxy", () => ({
  hasNativeStreamProxy: () => mocks.hasNativeStreamProxy(),
  registerStreamProxy: (...args: unknown[]) => mocks.registerStreamProxy(...args),
}));
vi.mock("@/lib/playback-history", () => ({
  savePlayback: (...args: unknown[]) => mocks.savePlayback(...args),
}));
vi.mock("@/lib/subtitles/search", () => ({
  searchSubtitles: (...args: unknown[]) => mocks.searchSubtitles(...args),
}));
vi.mock("@/lib/subtitles/addon-source", () => ({
  gatherSubtitleAddons: vi.fn(async () => []),
}));
vi.mock("@/lib/luma", () => ({
  lumaStore: () => ({
    recordProgress: mocks.lumaRecord,
    flushProgress: mocks.lumaFlush,
    getSnapshot: () => ({ document: { preferences: { rememberActivity: true } } }),
  }),
}));
vi.mock("@/lib/picker-cache", () => ({
  pinPickerCache: vi.fn(),
  unpinPickerCache: vi.fn(),
}));
vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: {
      streamCacheRetentionHours: 24,
      deleteWatchedDownloads: false,
      preferredSubLangs: ["en"],
      preferredAudioLangs: ["en"],
      preferredLanguages: ["en"],
      subProvidersEnabled: { wyzie: true, addons: true, opensubtitles: true },
      subtitleAutoSync: false,
      subAssOverride: "no",
      subtitlesOffByDefault: false,
      preferEmbeddedSubs: false,
      forcedSubsWhenNativeAudio: false,
      subtitleAutoUpgrade: false,
      trackBlockWords: [],
      audioNormalize: false,
      audioProfile: "default",
      audioDevice: "auto",
      seekPreviewEnabled: false,
      cwSnapshotFullQuality: false,
      anilistAutoSync: false,
      malAutoSync: false,
      tmdbKey: "",
      downloadDir: "",
    },
  }),
}));
vi.mock("@/lib/download/downloads-store", () => ({
  useDownloads: () => [],
  downloadSnapshot: () => [],
}));
vi.mock("@/lib/simkl/scrobble-hook", () => ({ useSimklScrobble: vi.fn() }));
vi.mock("@/lib/trakt/scrobble-hook", () => ({ useTraktScrobble: vi.fn() }));
vi.mock("./use-stremio-sync", () => ({
  useStremioSync: vi.fn(),
  videoIdFor: () => null,
}));
vi.mock("./use-addon-player-events", () => ({ useAddonPlayerEvents: vi.fn() }));
vi.mock("./use-auto-sync", () => ({ useAutoSync: vi.fn() }));
vi.mock("./use-sub-style-apply", () => ({ useSubStyleApply: vi.fn() }));
vi.mock("./use-power-inhibit", () => ({ usePowerInhibit: vi.fn() }));
vi.mock("./use-webview-memory", () => ({ useWebviewMemory: vi.fn() }));
vi.mock("@/lib/i18n", () => ({
  t: (s: string) => s,
  useT: () => (s: string) => s,
}));

const HASH_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const HASH_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  setPlaybackClock(0, 0);
  mocks.searchSubtitles.mockResolvedValue([]);
  mocks.hasNativeStreamProxy.mockReturnValue(false);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  setPlaybackClock(0, 0);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const defaultSettings = {
  streamCacheRetentionHours: 24,
  deleteWatchedDownloads: false,
  preferredSubLangs: ["en"],
  preferredAudioLangs: ["en"],
  preferredLanguages: ["en"],
  subProvidersEnabled: { wyzie: true, addons: true, opensubtitles: true },
  subtitleAutoSync: false,
  subAssOverride: "no",
  subtitlesOffByDefault: false,
  preferEmbeddedSubs: false,
  forcedSubsWhenNativeAudio: false,
  subtitleAutoUpgrade: false,
  trackBlockWords: [],
  audioNormalize: false,
  audioProfile: "default",
  audioDevice: "auto",
  seekPreviewEnabled: false,
  cwSnapshotFullQuality: false,
  anilistAutoSync: false,
  malAutoSync: false,
  tmdbKey: "",
  downloadDir: "",
} as never;

describe("useStreamSwitcher single reactive activeSrc + P2P lifecycle + track reload", () => {
  it("cleans up P2P-A on swap, records P2P-B in playback-history, reloads tracks for P2P-B, and schedules removal of P2P-B on exit", async () => {
    const srcA: PlayerSrc = {
      meta: { id: "tt7654321", type: "movie", name: "Sync Movie" },
      title: "Sync Movie",
      url: `http://127.0.0.1:5000/stream/${HASH_A}/0`,
      subtitlePreselect: { off: false, url: "https://subs.example/old.srt", lang: "en" },
      streamRef: {
        infoHash: HASH_A,
        fileIdx: 0,
        addonId: "torrentio",
        title: "Release-A-1080p",
        parsedTitle: "Sync.Movie.A",
      },
    };

    const urlB = `http://127.0.0.1:5001/stream/${HASH_B}/1`;
    mocks.resolveStream.mockResolvedValue({
      ok: true,
      via: "p2p",
      data: {
        url: urlB,
        fileIdx: 1,
        headers: { "X-Custom": "b" },
        notWebReady: true,
        subtitles: [{ url: "https://subs.example/b.srt", lang: "fr" }],
      },
    });

    const bridge = {
      load: vi.fn(async () => {}),
      play: vi.fn(async () => {}),
      setVolume: vi.fn(),
      setMuted: vi.fn(),
      setAudioNormalize: vi.fn(),
      setAudioProfile: vi.fn(),
      setAudioDevice: vi.fn(),
      setAudioTrack: vi.fn(),
      setSubtitleTrack: vi.fn(),
      setSubVisible: vi.fn(),
      addSubtitle: vi.fn(async () => true),
      setMediaInfo: vi.fn(),
    } as unknown as PlayerBridge;

    let latest: {
      activeSrc: PlayerSrc;
      onSwitchStream: (stream: ScoredStream) => Promise<void>;
    } | null = null;

    function Harness({ snap }: { snap: PlayerSnapshot }) {
      const bridgeRef = useRef<PlayerBridge | null>(bridge);
      const videoMountRef = useRef<HTMLDivElement | null>(null);
      const castActiveRef = useRef(false);
      const switcher = useStreamSwitcher({
        bridgeRef,
        src: srcA,
        snap,
        debrids: [],
      });

      usePlayerMedia({
        src: switcher.activeSrc,
        selectedSrc: switcher.activeSrc,
        snap,
        engine: "mpv",
        settings: defaultSettings,
        authKey: null,
        bridgeRef,
        bridgeReady: true,
        bridgeKey: "mpv",
        videoMountRef,
        toggleFullscreen: vi.fn(),
        castActiveRef,
        season: undefined,
        episode: undefined,
      });

      latest = {
        activeSrc: switcher.activeSrc,
        onSwitchStream: switcher.onSwitchStream,
      };
      return null;
    }

    const playingSnap: PlayerSnapshot = {
      ...emptySnapshot,
      status: "playing",
      durationSec: 5400,
      audioTracks: [{ id: "a1", label: "English", lang: "en", kind: "audio", selected: true }],
    };

    await act(async () => {
      setPlaybackClock(600, 650);
      root.render(<Harness snap={playingSnap} />);
      await Promise.resolve();
    });

    expect(mocks.cancelTorrentRemoval).toHaveBeenCalledWith(HASH_A);
    expect(mocks.searchSubtitles).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "Sync.Movie.A" }),
      expect.anything(),
    );

    mocks.searchSubtitles.mockClear();
    mocks.savePlayback.mockClear();
    mocks.torrentEngineRemove.mockClear();

    const streamB = {
      infoHash: HASH_B,
      fileIdx: 1,
      addonId: "mediafusion",
      title: "Release-B-4K",
      parsedTitle: "Sync.Movie.B",
      cached: {},
    } as unknown as ScoredStream;

    await act(async () => {
      await latest!.onSwitchStream(streamB);
    });
    await act(async () => {
      await Promise.resolve();
    });

    // 1. activeSrc updated cleanly (clearing subtitlePreselect and propagating headers/notWebReady/subtitles)
    expect(latest!.activeSrc.url).toBe(urlB);
    expect(latest!.activeSrc.streamRef?.infoHash).toBe(HASH_B);
    expect(latest!.activeSrc.headers).toEqual({ "X-Custom": "b" });
    expect(latest!.activeSrc.notWebReady).toBe(true);
    expect(latest!.activeSrc.subtitles).toEqual([{ url: "https://subs.example/b.srt", lang: "fr" }]);
    expect(latest!.activeSrc.subtitlePreselect).toBeUndefined();

    // 2. Old torrent P2P-A removed immediately on swap
    expect(mocks.torrentEngineRemove).toHaveBeenCalledWith(HASH_A, false);

    // 3. Playback history updated with P2P-B
    expect(mocks.savePlayback).toHaveBeenCalledWith(
      "tt7654321",
      expect.objectContaining({
        infoHash: HASH_B,
        url: urlB,
        addonId: "mediafusion",
      }),
      undefined,
      undefined,
    );

    // 4. Track autoload re-ran for P2P-B
    expect(mocks.searchSubtitles).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "Sync.Movie.B" }),
      expect.anything(),
    );

    // 5. Player exit schedules removal of P2P-B (not P2P-A)
    mocks.scheduleTorrentRemoval.mockClear();
    await act(async () => {
      root.unmount();
    });
    // Recreate root for afterEach unmount safety
    root = createRoot(host);

    expect(mocks.scheduleTorrentRemoval).toHaveBeenCalledWith(HASH_B, false);
    expect(mocks.scheduleTorrentRemoval).not.toHaveBeenCalledWith(HASH_A, expect.anything());
  });

  it("removes P2P-B if b.load() fails or swap aborts after resolveStream added P2P-B", async () => {
    const srcA: PlayerSrc = {
      meta: { id: "tt7654321", type: "movie", name: "Sync Movie" },
      title: "Sync Movie",
      url: `http://127.0.0.1:5000/stream/${HASH_A}/0`,
      streamRef: { infoHash: HASH_A, fileIdx: 0, addonId: "torrentio" },
    };

    const urlB = `http://127.0.0.1:5001/stream/${HASH_B}/0`;
    mocks.resolveStream.mockResolvedValue({
      ok: true,
      via: "p2p",
      data: { url: urlB, fileIdx: 0 },
    });

    const bridge = {
      load: vi.fn(async () => {
        throw new Error("load failed");
      }),
      play: vi.fn(async () => {}),
    } as unknown as PlayerBridge;

    let switcherState: ReturnType<typeof useStreamSwitcher> | null = null;
    function Harness() {
      const bridgeRef = useRef<PlayerBridge | null>(bridge);
      switcherState = useStreamSwitcher({
        bridgeRef,
        src: srcA,
        snap: emptySnapshot,
        debrids: [],
        streamCacheRetentionHours: 0,
      });
      return null;
    }

    await act(async () => {
      root.render(<Harness />);
    });

    await act(async () => {
      await switcherState!.onSwitchStream({
        infoHash: HASH_B,
        addonId: "comet",
        cached: {},
      } as unknown as ScoredStream);
    });

    // b.load() threw after resolveStream added P2P-B -> P2P-B cleaned up immediately with purge=true (retention=0)
    expect(mocks.torrentEngineRemove).toHaveBeenCalledWith(HASH_B, true);
    expect(switcherState!.activeSrc.url).toBe(srcA.url);
    expect(switcherState!.swapError).toBeTruthy();

    // Also test abort while registerStreamProxy is awaiting after resolveStream
    mocks.torrentEngineRemove.mockClear();
    mocks.hasNativeStreamProxy.mockReturnValue(true);
    let releaseProxy!: (v: { url: string }) => void;
    mocks.registerStreamProxy.mockImplementation(
      () => new Promise<{ url: string }>((resolve) => { releaseProxy = resolve; }),
    );
    mocks.resolveStream.mockResolvedValue({
      ok: true,
      via: "p2p",
      data: { url: urlB, fileIdx: 0, headers: { Authorization: "Bearer x" } },
    });

    let swapPromise!: Promise<void>;
    await act(async () => {
      swapPromise = switcherState!.onSwitchStream({
        infoHash: HASH_B,
        addonId: "comet",
        cached: {},
      } as unknown as ScoredStream);
      await Promise.resolve();
    });

    // Unmount aborts the in-flight swap before proxy resolves
    await act(async () => {
      root.unmount();
    });
    root = createRoot(host);

    await act(async () => {
      releaseProxy({ url: "http://127.0.0.1:9999/proxy" });
      await swapPromise;
    });

    expect(mocks.torrentEngineRemove).toHaveBeenCalledWith(HASH_B, true);
  });
});

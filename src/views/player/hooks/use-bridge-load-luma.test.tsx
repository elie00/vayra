// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lumaStore } from "@/lib/luma";
import { emptySnapshot, type PlayerBridge } from "@/lib/player/bridge";
import { readResumeEntry, saveResumeBatch } from "@/lib/resume";
import { libraryGetOne, type LibraryItem } from "@/lib/stremio";
import type { PlayerSrc } from "@/lib/view";
import { PanelsLayer } from "../panels-layer";
import { useBridgeLoad } from "./use-bridge-load";

vi.mock("@/lib/settings", () => ({
  useSettings: () => ({ settings: { resumePrompt: true, resumePlayback: true } }),
}));

vi.mock("@/lib/profiles", () => ({
  useActiveKid: () => false,
}));

vi.mock("@/lib/i18n", () => ({
  useT: () => (key: string, args?: Record<string, unknown>) =>
    args ? key.replace(/\{(\w+)\}/g, (_, k: string) => String(args[k] ?? "")) : key,
}));

vi.mock("@/lib/stremio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/stremio")>();
  return {
    ...actual,
    libraryGetOne: vi.fn(async () => null),
  };
});

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function makeBridge() {
  const load = vi.fn(async () => {});
  const play = vi.fn(async () => {});
  const pause = vi.fn();
  const seek = vi.fn();
  const subscribe = vi.fn(() => () => {});
  return {
    bridge: { load, play, pause, seek, subscribe } as unknown as PlayerBridge,
    load,
    play,
    pause,
    seek,
  };
}

describe("useBridgeLoad LUMA precedence & pre-prompt completion", () => {
  it("resumes from LUMA (VAYRA Connect) when authKey is null or Stremio is older and feeds savedAt to PanelsLayer", async () => {
    const now = Date.now();
    const lumaAt = now - 2 * 86_400_000;
    const meta = { id: "tt1234567", type: "movie" as const, name: "Connect Film" };
    lumaStore().importResumes([
      {
        ref: { kind: "catalog", metaId: meta.id, mediaType: "movie" },
        presentation: { title: meta.name },
        positionMs: 1_200_000,
        durationMs: 5_400_000,
        updatedAt: lumaAt,
      },
    ]);
    // Older local harbor.resume & older Stremio record must lose to fresher LUMA
    saveResumeBatch([{ id: meta.id, ms: 300_000, t: lumaAt - 60_000, durationMs: 5_400_000 }]);
    vi.mocked(libraryGetOne).mockResolvedValue({
      _id: meta.id,
      type: "movie",
      name: meta.name,
      removed: false,
      temp: false,
      _ctime: "",
      _mtime: new Date(lumaAt - 30_000).toISOString(),
      state: { timeOffset: 400_000, duration: 5_400_000 },
    } satisfies LibraryItem);

    const { bridge, load, pause } = makeBridge();
    const src: PlayerSrc = {
      meta,
      title: meta.name,
      url: "https://example.invalid/connect-film.mp4",
    };

    function Probe() {
      const state = useBridgeLoad({
        bridgeRef: { current: bridge },
        inRoomRef: { current: false },
        isHostRef: { current: false },
        bridgeReady: true,
        bridgeKey: "mpv",
        src,
        transcodedUrl: null,
        season: undefined,
        episode: undefined,
        authKey: "auth-key",
      });
      return (
        <PanelsLayer
          isSeriesPlayback={false}
          meta={meta}
          currentEpisode={undefined}
          episodePanelOpen={false}
          onOpenEpisodePanel={() => {}}
          onCloseEpisodePanel={() => {}}
          upNextButtonVisible={false}
          episodesCorner="top-right"
          episodesHidden={false}
          roomGuest={false}
          onHostAdvance={() => {}}
          watchedFor={() => false}
          nextEp={null}
          onRestart={() => {}}
          pendingResumeSec={state.pendingResumeSec}
          durationSec={5400}
          resumeTitle={meta.name}
          onResume={() => state.acknowledgeResume("resume")}
          onRecap={(s) => state.acknowledgeResume(s)}
          onStartOver={() => state.acknowledgeResume("start-over")}
          showHeaderWarning={false}
          showNoAudioWarning={false}
          onUseMpv={() => {}}
          onDismissNoAudio={() => {}}
          onPickAnother={() => {}}
        />
      );
    }

    await act(async () => root.render(<Probe />));
    expect(load).toHaveBeenCalledTimes(1);
    expect(pause).toHaveBeenCalled();
    // 1_200_000 ms = 20:00 -> prompt shown and savedAt projected into harbor.resume
    expect(host.textContent).toContain("Resume from 20:00");
    expect(host.textContent).toContain("Replay the previous 45 seconds");
    expect(readResumeEntry(meta.id)?.ms).toBe(1_200_000);
    expect(readResumeEntry(meta.id)?.t).toBe(lumaAt);
  });

  it("picks up LUMA resume when authKey is null and skips prompt if within last 30s", async () => {
    const now = Date.now();
    const meta = { id: "tt7654321", type: "movie" as const, name: "Near End Film" };
    // 975s / 1000s = 25s remaining (<= 30s threshold)
    lumaStore().importResumes([
      {
        ref: { kind: "catalog", metaId: meta.id, mediaType: "movie" },
        presentation: { title: meta.name },
        positionMs: 975_000,
        durationMs: 1_000_000,
        updatedAt: now - 5_000,
      },
    ]);
    // Ensure LUMA completed or resumes within 30s skips prompt and starts at 0
    const { bridge, load, play, pause } = makeBridge();
    const src: PlayerSrc = {
      meta,
      title: meta.name,
      url: "https://example.invalid/near-end.mp4",
    };
    let pending: number | null = null;
    function Probe() {
      const state = useBridgeLoad({
        bridgeRef: { current: bridge },
        inRoomRef: { current: false },
        isHostRef: { current: false },
        bridgeReady: true,
        bridgeKey: "mpv",
        src,
        transcodedUrl: null,
        season: undefined,
        episode: undefined,
        authKey: null,
      });
      pending = state.pendingResumeSec;
      return null;
    }

    await act(async () => root.render(<Probe />));
    expect(pending).toBeNull();
    expect(pause).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledWith(expect.objectContaining({ startAtSec: undefined }));
    expect(play).toHaveBeenCalled();
    expect(emptySnapshot.status).toBe("idle");
  });

  it("treats a fresher LUMA completed entry as finished and ignores stale harbor.resume", async () => {
    const now = Date.now();
    const meta = { id: "tt9876543", type: "movie" as const, name: "Completed Film" };
    saveResumeBatch([{ id: meta.id, ms: 600_000, t: now - 60_000, durationMs: 3_600_000 }]);
    lumaStore().recordProgress({
      meta,
      positionMs: 3_300_000,
      durationMs: 3_600_000,
      updatedAt: now,
    });

    const { bridge, load, play, pause } = makeBridge();
    const src: PlayerSrc = {
      meta,
      title: meta.name,
      url: "https://example.invalid/completed.mp4",
    };
    let pending: number | null = null;
    function Probe() {
      const state = useBridgeLoad({
        bridgeRef: { current: bridge },
        inRoomRef: { current: false },
        isHostRef: { current: false },
        bridgeReady: true,
        bridgeKey: "mpv",
        src,
        transcodedUrl: null,
        season: undefined,
        episode: undefined,
        authKey: null,
      });
      pending = state.pendingResumeSec;
      return null;
    }

    await act(async () => root.render(<Probe />));
    expect(pending).toBeNull();
    expect(pause).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledWith(expect.objectContaining({ startAtSec: undefined }));
    expect(play).toHaveBeenCalled();
    expect(readResumeEntry(meta.id)).toBeNull();
  });
});

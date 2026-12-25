// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emptySnapshot, type PlayerBridge, type PlayerSource } from "@/lib/player/bridge";
import { setPlaybackClock, setPlaybackDownloaded, usePlaybackDownloadedGated } from "@/lib/player/playback-clock";
import { savePlayback } from "@/lib/playback-history";
import { playbackClockPosition } from "./player-snapshot";
import { readResumeMs, saveResumeMs } from "@/lib/resume";
import { libraryGetOne, type LibraryItem } from "@/lib/stremio";
import type { PlayerSrc } from "@/lib/view";
import { useBridgeLoad } from "./use-bridge-load";
import { useResumeAutosave } from "./use-resume-autosave";

const luma = vi.hoisted(() => ({ recordProgress: vi.fn(), flushProgress: vi.fn() }));
vi.mock("@/lib/luma", () => ({ lumaStore: () => luma }));
vi.mock("@/lib/settings", () => ({ useSettings: () => ({ settings: { resumePrompt: false, resumePlayback: true } }) }));
vi.mock("@/lib/playback-history", () => ({
  savePlayback: vi.fn(),
  readPlayback: vi.fn(() => null),
  streamMatchesEntry: vi.fn(() => false),
}));
vi.mock("@/lib/stremio", async (orig) => ({ ...await orig<typeof import("@/lib/stremio")>(), libraryGetOne: vi.fn() }));

let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  setPlaybackClock(0, 0);
  setPlaybackDownloaded(0);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function media(ep: number): PlayerSrc {
  return {
    meta: { id: "tt9999999", name: "Test", type: "series" },
    episode: { season: 1, episode: ep }, title: "Episode " + ep, url: "https://example.invalid/" + ep,
    streamRef: { addonId: "source" + ep },
  };
}

it("ignores an obsolete cloud resume without loading, playing or persisting it", async () => {
  let release!: () => void;
  vi.mocked(libraryGetOne).mockImplementationOnce(() => new Promise(resolve => {
    release = () => resolve({
      _id: "tt9999999", type: "series", name: "Test", removed: false, temp: false, _ctime: "", _mtime: "",
      state: { season: 1, episode: 1, timeOffset: 54000, duration: 1200000 },
    } satisfies LibraryItem);
  })).mockResolvedValue(null);
  const bridge = { load: vi.fn(async (_src: PlayerSource) => {}), play: vi.fn(async () => {}) };
  function Player({ ep }: { ep: number }) {
    useBridgeLoad({
      bridgeRef: { current: bridge as unknown as PlayerBridge },
      inRoomRef: { current: false }, isHostRef: { current: false },
      bridgeReady: true, bridgeKey: "mpv", src: media(ep), transcodedUrl: null,
      season: 1, episode: ep, authKey: "fixture",
    });
    return null;
  }
  await act(async () => root.render(<Player ep={1} />));
  await act(async () => root.render(<Player ep={2} />));
  await act(async () => release());
  expect(bridge.load.mock.calls.map(([source]) => source.url)).toEqual([media(2).url]);
  expect(bridge.play).toHaveBeenCalledOnce();
  expect(readResumeMs(media(1).meta.id, 1, 1)).toBe(0);
});

it("flushes the prior episode only, including its own source and progress", async () => {
  function Player({ ep }: { ep: number }) {
    useResumeAutosave({
      src: media(ep), snap: { ...emptySnapshot, status: "playing", durationSec: 1200 }, season: 1, episode: ep,
    });
    return null;
  }
  await act(async () => root.render(<Player ep={1} />));
  setPlaybackClock(45, 50);
  await act(async () => root.render(<Player ep={2} />));
  await act(async () => root.render(null));
  expect(luma.recordProgress).toHaveBeenCalledOnce();
  expect(luma.recordProgress).toHaveBeenCalledWith(expect.objectContaining({
    episode: { season: 1, episode: 1 }, positionMs: 45000,
  }));
  expect(savePlayback).toHaveBeenCalledWith("tt9999999", expect.objectContaining({ addonId: "source1" }), 1, 1);
  expect(readResumeMs("tt9999999", 1, 2)).toBe(0);
});

it.each(["download", "buffer", "late-position", "new-position"])(
  "isolates resume positions across mpv load boundaries (%s)",
  async (event) => {
    let fraction = 0;
    function Player({ ep }: { ep: number }) {
      fraction = usePlaybackDownloadedGated(true);
      useResumeAutosave({
        src: media(ep), snap: { ...emptySnapshot, status: "playing", durationSec: 1200 },
        season: 1, episode: ep, engine: "mpv",
      });
      return null;
    }
    await act(async () => root.render(<Player ep={1} />));
    setPlaybackClock(45, 50);
    await act(async () => root.render(<Player ep={2} />));
    // The old engine can still publish while the new cloud resume is pending.
    if (event === "download") {
      await act(async () => setPlaybackDownloaded(0.25));
      expect(fraction).toBe(0.25);
    }
    if (event === "buffer") setPlaybackClock(45, 65);
    if (event === "late-position") setPlaybackClock(46, 65);
    if (event === "new-position") {
      setPlaybackClock(0, 0);
      setPlaybackClock(45, 55);
    }
    await act(async () => root.render(null));
    expect(readResumeMs("tt9999999", 1, 1)).toBe(45000);
    expect(readResumeMs("tt9999999", 1, 2)).toBe(event === "new-position" ? 45000 : 0);
  },
);

it("keeps the previous bookmark through buffering, pause and exit before the first frame", async () => {
  const src = media(1);
  saveResumeMs(src.meta.id, 19352, 1, 1, 3599137);
  function Probe({ rendered }: { rendered: boolean }) {
    const snap = { ...emptySnapshot, status: "paused" as const, durationSec: 3599.137, positionSec: 15.352, rendered };
    useResumeAutosave({ src, snap, season: 1, episode: 1, engine: "mpv" });
    return null;
  }
  await act(async () => root.render(<Probe rendered={false} />));
  const target = { ...emptySnapshot, positionSec: 15.352, rendered: false };
  setPlaybackClock(playbackClockPosition(target), 30);
  window.dispatchEvent(new Event("vayra:flush-persist"));
  await act(async () => root.render(null));
  expect(readResumeMs(src.meta.id, 1, 1)).toBe(19352);
  expect(luma.recordProgress).not.toHaveBeenCalled();
  expect(savePlayback).not.toHaveBeenCalled();
  expect(playbackClockPosition({ ...target, rendered: true })).toBe(15.352);
  expect(playbackClockPosition({ ...target, rendered: undefined })).toBe(15.352);
});

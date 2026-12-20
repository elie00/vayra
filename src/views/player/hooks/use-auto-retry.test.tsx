// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { PlayerSnapshot } from "@/lib/player/bridge";
import type { PlayerSrc } from "@/lib/view";
import { parseEngineStats } from "@/lib/torrent/engine-stats";

vi.mock("@/lib/player/playback-clock", () => ({
  getPlaybackBuffered: () => 0,
  getPlaybackPosition: () => 0,
  usePlaybackFlag: () => false,
}));
vi.mock("@/lib/picker-cache", () => ({ clearOnePickerCache: vi.fn() }));
vi.mock("@/lib/streams/resolve", () => ({ resolveViaDebrids: vi.fn() }));
vi.mock("@/lib/stream-proxy", () => ({ hasNativeStreamProxy: () => false, registerStreamProxy: vi.fn() }));
vi.mock("@/lib/stremio-server", () => ({ buildTranscodedUrl: vi.fn(), probeStremioServer: vi.fn() }));

import { useAutoRetry } from "./use-auto-retry";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function Probe({ src }: { src: PlayerSrc }) {
  useAutoRetry({
    bridgeRef: { current: null },
    src,
    snap: { status: "playing", errorCode: null, durationSec: 0, videoWidth: 1920, videoHeight: 1080 } as unknown as PlayerSnapshot,
    stremioServerTranscode: false,
    instantPlay: true,
    inRoom: false,
    debrids: [],
    selfFrameReadyRef: { current: true },
    openPicker: vi.fn(),
    engineFailure: false,
    isP2pEngine: false,
    engineStats: null,
  });
  return null;
}

it("does not watch a file on this computer for a start that never comes", () => {
  // 17 October: after a downloaded episode stopped, "local file: skipping
  // auto-retry (source did not start after 75s)" was logged every second.
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const root = createRoot(document.createElement("div"));
  const local = { url: "/Users/me/Downloads/Show - S04E04.mkv", meta: { id: "tt1" } } as unknown as PlayerSrc;
  act(() => root.render(<Probe src={local} />));
  act(() => vi.advanceTimersByTime(120_000));
  expect(warn.mock.calls.filter(([m]) => String(m).includes("did not start"))).toHaveLength(0);
  act(() => root.unmount());
});

it("keeps a fully downloaded episode when the rest of the torrent is idle", () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const openPicker = vi.fn();
  function CachedEpisode() {
    useAutoRetry({
      bridgeRef: { current: null },
      src: { url: "http://127.0.0.1:5000/stream/episode/0", meta: { id: "tt1" } } as PlayerSrc,
      snap: { status: "loading", errorCode: null, durationSec: 0, videoWidth: 0 } as PlayerSnapshot,
      stremioServerTranscode: false,
      instantPlay: true,
      inRoom: false,
      debrids: [],
      selfFrameReadyRef: { current: false },
      openPicker,
      engineFailure: false,
      isP2pEngine: true,
      engineStats: parseEngineStats({ downloaded: 7e9, streamLen: 7e9, finished: true }, null),
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<CachedEpisode />));
  act(() => vi.advanceTimersByTime(48_000));
  expect(openPicker).not.toHaveBeenCalled();
  act(() => root.unmount());
});

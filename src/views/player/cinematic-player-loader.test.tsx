// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { PlayerSnapshot } from "@/lib/player/bridge";
import { parseEngineStats, type EngineStats } from "@/lib/torrent/engine-stats";
import { setPlaybackClock } from "@/lib/player/playback-clock";
import type { PlayerSrc } from "@/lib/view";

vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("@/lib/profiles", () => ({ useActiveKid: () => null }));
vi.mock("@/chrome/topbar", () => ({ Topbar: () => null }));
vi.mock("@/components/harbor-loader", () => ({ HarborLoader: () => null }));
vi.mock("./loader-logo-or-text", () => ({ LoaderLogoOrText: () => null }));

import { CinematicPlayerLoader } from "./cinematic-player-loader";

afterEach(() => {
  setPlaybackClock(0, 0);
  vi.unstubAllGlobals();
});

const snap = { status: "loading", errorCode: null, buffering: false } as unknown as PlayerSnapshot;
const torrent = {
  url: "http://127.0.0.1:52527/stream/3adac0d5dffe82db8637d7eaa7c3c25e8b10aeed/1",
  meta: { id: "tt1234567", name: "Show" },
  title: "Show",
} as unknown as PlayerSrc;

function render(src: PlayerSrc, onCancel: () => void, onNextSource?: () => void) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() => root.render(<CinematicPlayerLoader src={src} snap={snap} onCancel={onCancel} onNextSource={onNextSource} />));
  const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(label)) ?? null;
  return { button, unmount: () => act(() => root.unmount()) };
}

it("offers the next source while a stream loads, and the source list", () => {
  // The screen advised another source but only offered "Cancel".
  const onCancel = vi.fn();
  const onNextSource = vi.fn();
  const { button, unmount } = render(torrent, onCancel, onNextSource);
  act(() => button("Next source")!.click());
  expect(onNextSource).toHaveBeenCalledOnce();
  act(() => button("Choose another source")!.click());
  expect(onCancel).toHaveBeenCalledOnce();
  unmount();
});

it("keeps startup indeterminate until the first frame even with a fast multi-episode torrent", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const src = { ...torrent, streamRef: { size: 85 * 1024 ** 3 } };
  const update = (stats: EngineStats | null, changes: Partial<PlayerSnapshot> = {}) => {
    act(() => root.render(
      <CinematicPlayerLoader src={src} snap={{ ...snap, ...changes }} engineStats={stats} onCancel={vi.fn()} />,
    ));
    return host.querySelector('[role="progressbar"]')!;
  };
  expect(update(null).getAttribute("aria-label")).toBe("Finding peers");
  const peers = parseEngineStats({ peers: 20 }, null);
  expect(update(peers).getAttribute("aria-label")).toBe("Waiting for video data");
  const stats = {
    ...peers, downloaded: 112 * 1024 ** 2, downloadSpeed: 7.3 * 1024 ** 2, streamLen: 6.5 * 1024 ** 3,
  };
  const bar = update(stats);
  expect(bar.getAttribute("aria-label")).toBe("Opening video file");
  expect(bar.hasAttribute("aria-valuenow")).toBe(false);
  expect(host.textContent).toContain("20 peers · 7.3 MB/s · 112.0 MB / 6.50 GB");
  expect(host.textContent).not.toContain("large file");
  const opened = { status: "playing" as const, durationSec: 3600, rendered: false };
  expect(update(stats, opened).getAttribute("aria-label")).toBe("Waiting for the first frame");
  expect(bar.hasAttribute("aria-valuenow")).toBe(false);
  expect(update(stats, { ...opened, buffering: true }).getAttribute("aria-label")).toBe("Buffering");
  expect(update(stats, { ...opened, rendered: true }).getAttribute("aria-valuenow")).toBe("100");
  act(() => root.unmount());
});

it("has no next source for a file on this computer", () => {
  const local = { ...torrent, url: "/Users/me/Downloads/Show - S01E01.mkv" } as PlayerSrc;
  const { button, unmount } = render(local, vi.fn(), vi.fn());
  expect(button("Next source")).toBeNull();
  expect(button("Cancel")).not.toBeNull();
  unmount();
});

it("points to the next source once a torrent has loaded for 20 seconds", () => {
  // The player's own "stalled" notice came only after 50 s.
  vi.useFakeTimers();
  try {
    const { button, unmount } = render(torrent, vi.fn(), vi.fn());
    expect(button("Next source")!.dataset.emphasis).toBeUndefined();
    act(() => vi.advanceTimersByTime(19_000));
    expect(button("Next source")!.dataset.emphasis).toBeUndefined();
    act(() => vi.advanceTimersByTime(1_500));
    expect(button("Next source")!.dataset.emphasis).toBe("on");
    expect(button("Next source")!.closest("div")!.parentElement!.textContent).toContain("This source is taking a while.");
    unmount();
  } finally {
    vi.useRealTimers();
  }
});

it("drops the loader and suppresses lagging when clock advances while playing even if rendered is false", () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const onShowingChange = vi.fn();
    const host = document.createElement("div");
    const root = createRoot(host);
    const playingNoRestart = {
      status: "playing",
      errorCode: null,
      buffering: false,
      durationSec: 0,
      rendered: false,
    } as unknown as PlayerSnapshot;

    setPlaybackClock(1.2, 0);
    act(() =>
      root.render(
        <CinematicPlayerLoader
          src={torrent}
          snap={playingNoRestart}
          onCancel={vi.fn()}
          onNextSource={vi.fn()}
          onShowingChange={onShowingChange}
        />,
      ),
    );
    expect(onShowingChange).toHaveBeenLastCalledWith(false);
    act(() => vi.advanceTimersByTime(25_000));
    expect(host.textContent).not.toContain("This source is taking a while.");
    act(() => root.unmount());
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the loader visible when rendered is false and status is still loading", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const onShowingChange = vi.fn();
  const host = document.createElement("div");
  const root = createRoot(host);
  setPlaybackClock(0, 0);
  act(() =>
    root.render(
      <CinematicPlayerLoader
        src={torrent}
        snap={{ status: "loading", errorCode: null, buffering: false, rendered: false } as unknown as PlayerSnapshot}
        onCancel={vi.fn()}
        onShowingChange={onShowingChange}
      />,
    ),
  );
  expect(onShowingChange).toHaveBeenLastCalledWith(true);
  act(() => root.unmount());
});

it("displays downloaded size alongside peers and speed when downloaded > 0", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const stats = {
    peers: 5,
    unchoked: 3,
    downloaded: 15 * 1024 ** 2,
    downloadSpeed: 2.5 * 1024 ** 2,
    streamProgress: 0.1,
    streamLen: null,
    peerSearchRunning: true,
    peersSeen: null,
    peersDead: null,
    peersTrying: null,
    finished: false,
    sawData: true,
  } as EngineStats;

  act(() =>
    root.render(
      <CinematicPlayerLoader
        src={torrent}
        snap={snap}
        engineStats={stats}
        onCancel={vi.fn()}
      />,
    ),
  );
  expect(host.textContent).toContain("3 peers · 2.5 MB/s · 15.0 MB");

  act(() =>
    root.render(
      <CinematicPlayerLoader
        src={torrent}
        snap={snap}
        engineStats={{ ...stats, downloaded: 0 }}
        onCancel={vi.fn()}
      />,
    ),
  );
  expect(host.textContent).toContain("3 peers · 2.5 MB/s");
  expect(host.textContent).not.toContain("0 KB");
  act(() => root.unmount());
});

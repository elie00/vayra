// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Meta } from "@/lib/cinemeta";
import { emptySnapshot, type PlayerSnapshot } from "@/lib/player/bridge";
import type { PlayerSrc } from "@/lib/view";
import type { ControlContext } from "@/components/player/transport/control-renderer";

vi.mock("@/lib/i18n", () => ({
  useT: () => (key: string) => key,
}));

vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: {
      hotkeys: {},
      seekBackStepSec: 10,
      seekForwardStepSec: 10,
      playerEscExitsFullscreen: false,
      playerConfirmLeave: false,
      instantPlay: true,
      localPlaybackMode: "ask",
      spoilerMode: "off",
      region: "US",
      preferredLanguages: ["English"],
      iptvPlaylists: [
        { id: "src-1", name: "Playlist One", url: "https://example.com/1.m3u" },
        { id: "src-2", name: "Playlist Two", url: "https://example.com/2.m3u" },
      ],
      subStyle: "shadow",
      subFontFamily: "inter",
      subFontSize: 28,
      subFontColor: "#FFFFFF",
      subBorderColor: "#000000",
      subBorderSize: 0,
      subMarginY: 10,
      subAlignX: "center",
      subAssOverride: "scale",
      subBoxOpacity: 0.6,
      subBoxColor: "#000000",
      subOpacity: 1,
      subLineSpacing: 0,
      customFonts: [],
    },
    update: vi.fn(),
  }),
}));

vi.mock("@/lib/view", () => ({
  useView: () => ({
    openPicker: vi.fn(),
    replacePlayerSrc: vi.fn(),
  }),
  useScrollMemory: vi.fn(),
}));

vi.mock("@/lib/debrid/registry", () => ({
  useDebridClients: () => [],
}));

vi.mock("@/lib/fullscreen-state", () => ({
  isAnyFullscreen: vi.fn().mockResolvedValue(false),
  exitAnyFullscreen: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/player/leave-confirm", () => ({
  getLeaveConfirm: () => ({ open: false, onConfirm: null }),
  openLeaveConfirm: vi.fn(),
}));

vi.mock("@/lib/player/playback-clock", () => ({
  getPlaybackPosition: () => 0,
}));

vi.mock("@/lib/player-prefs", () => ({
  writePlayerPrefs: vi.fn(),
  writeEpisodeDelayPrefs: vi.fn(),
}));

vi.mock("@/lib/player-volume", () => ({
  writePlayerVolume: vi.fn(),
}));

vi.mock("@/components/player/episode-panel/use-season-browser", () => ({
  useSeasonBrowser: () => ({
    seasons: [1, 2],
    season: 1,
    setSeason: vi.fn(),
    episodes: [],
    loading: false,
  }),
}));

vi.mock("@/lib/dvr/provider", () => ({
  useDvr: () => ({
    sessions: [],
    start: vi.fn(),
    stop: vi.fn(),
    reveal: vi.fn(),
    defaultDir: vi.fn().mockResolvedValue("/tmp"),
  }),
}));

vi.mock("@/components/player/dvr-modal/new-view", () => ({
  NewRecordingView: () => <div data-testid="dvr-new-view" />,
}));

vi.mock("@/components/player/dvr-modal/active-view", () => ({
  ActiveView: () => <div data-testid="dvr-active-view" />,
}));

vi.mock("@/lib/iptv/favorites", () => ({
  FAVORITES_GROUP_KEY: "__favorites__",
  useFavorites: () => ({ items: new Map(), ids: new Set(), count: 0, hydrate: vi.fn() }),
}));

vi.mock("@/lib/iptv/store", () => ({
  getCachedPlaylist: () => ({ id: "src-1", name: "Playlist One", channels: [], groups: [] }),
}));

vi.mock("@/views/live/hooks/use-iptv-playlist", () => ({
  useIptvPlaylist: () => ({ state: { kind: "idle" } }),
}));

vi.mock("@/views/live/hooks/use-epg", () => ({
  useEpg: () => ({ index: new Map() }),
  useNowTick: () => Date.now(),
}));

vi.mock("@/views/live/hooks/use-all-playlists", () => ({
  useAllPlaylists: () => new Map(),
}));

vi.mock("@/views/live/hooks/use-channel-filter", () => ({
  useChannelFilter: () => ({ visible: [], counts: new Map() }),
}));

vi.mock("@/views/live/category-sidebar", () => ({
  CategorySidebar: () => null,
}));

vi.mock("@/views/live/guide/guide-view", () => ({
  GuideView: () => null,
}));

vi.mock("@/components/player/live-channel-overlay/current-channel-info", () => ({
  CurrentChannelInfo: () => null,
}));

vi.mock("@/lib/cast", () => ({
  discoverCastDevices: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/components/player/cast-icon", () => ({
  CastIcon: () => null,
}));

vi.mock("@/lib/player/auto-sync-state", () => ({
  triggerManualAutoSync: vi.fn(),
  useAutoSyncState: () => ({ canTrigger: false, status: "idle", offsetSec: null }),
}));

vi.mock("@/mobile/haptics", () => ({
  haptic: vi.fn(),
}));

vi.mock("@/mobile/use-sheet-drag", () => ({
  useSheetDrag: vi.fn(),
}));

import { useKeyboardShortcuts } from "./use-keyboard-shortcuts";
import { useLiveChannelOverlay } from "./use-live-channel-overlay";
import { EpisodePanel } from "@/components/player/episode-panel";
import { DvrModal } from "@/components/player/dvr-modal";
import { LiveChannelOverlay } from "@/components/player/live-channel-overlay/overlay";
import { SubStyleBar } from "@/components/player/sub-style-bar";
import { SubSyncBar } from "@/components/player/sub-sync-bar";
import { CastMenu } from "@/components/player/cast-menu";
import { MobileMoreSheet } from "@/components/player/mobile-more-sheet";
import { closeStyleBar, openStyleBar, useStyleBarOpen } from "@/lib/player/sub-presets";
import { closeSyncBar, openSyncBar, useSyncBarOpen } from "@/lib/player/sub-sync";

const BASE_SNAP: PlayerSnapshot = {
  ...emptySnapshot,
  status: "playing",
  positionSec: 120,
  durationSec: 3600,
  videoWidth: 1920,
  videoHeight: 1080,
  rendered: true,
};

const TEST_META = {
  id: "tt1234567",
  type: "series",
  name: "Test Series",
} as Meta;

const LIVE_SRC: PlayerSrc = {
  meta: { id: "iptv:src-1::ch1", type: "tv", name: "Channel 1" } as Meta,
  url: "https://example.com/live.m3u8",
  title: "Channel 1",
  isLive: true,
};

const CONTROL_CTX = {
  snap: BASE_SNAP,
  onRate: vi.fn(),
  capabilities: { pictureInPicture: false },
  isLiveChannel: false,
  engine: "mpv",
} as unknown as ControlContext;

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const originalScrollTo = Element.prototype.scrollTo;

function mount(node: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(node);
  });
  return container;
}

function ShortcutsHarness({
  closePlayer,
  children,
}: {
  closePlayer: () => void;
  children?: React.ReactNode;
}) {
  const [drawMode, setDrawMode] = useState(false);
  useKeyboardShortcuts({
    bridgeRef: { current: null },
    snap: BASE_SNAP,
    drawMode,
    setDrawMode,
    closePlayer,
    playPauseToggle: vi.fn(),
    seekStep: vi.fn(),
    seekTo: vi.fn(),
    toggleFullscreen: vi.fn(),
    fullscreen: false,
    cycleSubtitles: vi.fn(),
    setShowStats: vi.fn(),
    metaId: "tt1234567",
  });
  return <>{children}</>;
}

function pressEscape(target: EventTarget = document.body, init: KeyboardEventInit = {}) {
  const ev = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    target.dispatchEvent(ev);
  });
  return ev;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Element.prototype.scrollTo = vi.fn();
  closeStyleBar();
  closeSyncBar();
});

afterEach(async () => {
  vi.useRealTimers();
  closeStyleBar();
  closeSyncBar();
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
  Element.prototype.scrollTo = originalScrollTo;
  vi.unstubAllGlobals();
});

describe("Layered Escape handling", () => {
  it("guards useKeyboardShortcuts against defaultPrevented and isComposing", async () => {
    const closePlayer = vi.fn();
    mount(<ShortcutsHarness closePlayer={closePlayer} />);

    pressEscape(document.body, { isComposing: true });
    expect(closePlayer).not.toHaveBeenCalled();

    const prevented = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    prevented.preventDefault();
    act(() => {
      document.body.dispatchEvent(prevented);
    });
    expect(closePlayer).not.toHaveBeenCalled();

    pressEscape();
    await act(async () => Promise.resolve());
    expect(closePlayer).toHaveBeenCalledTimes(1);
  });

  it("closes SeasonPicker before EpisodePanel, and EpisodePanel before closing player", async () => {
    const closePlayer = vi.fn();

    function TestHost() {
      const [open, setOpen] = useState(true);
      return (
        <ShortcutsHarness closePlayer={closePlayer}>
          <EpisodePanel
            open={open}
            onClose={() => setOpen(false)}
            meta={TEST_META}
            currentEpisode={undefined}
          />
        </ShortcutsHarness>
      );
    }

    mount(<TestHost />);
    const seasonBtn = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Season {n}"),
    )!;
    expect(seasonBtn).toBeTruthy();

    // Open SeasonPicker dropdown
    act(() => {
      seasonBtn.click();
    });
    expect(seasonBtn.getAttribute("aria-expanded")).toBe("true");

    // Composing Escape should not close dropdown, panel, or player
    pressEscape(document.body, { isComposing: true });
    expect(seasonBtn.getAttribute("aria-expanded")).toBe("true");
    expect(closePlayer).not.toHaveBeenCalled();

    // 1st Escape: closes SeasonPicker only
    const ev1 = pressEscape();
    expect(ev1.defaultPrevented).toBe(true);
    expect(seasonBtn.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector('[role="dialog"]')?.className).toContain("visible");
    expect(closePlayer).not.toHaveBeenCalled();

    // 2nd Escape: closes EpisodePanel only
    const ev2 = pressEscape();
    expect(ev2.defaultPrevented).toBe(true);
    expect(document.querySelector('[role="dialog"]')?.className).toContain("invisible");
    expect(closePlayer).not.toHaveBeenCalled();

    // 3rd Escape: closes player
    pressEscape();
    await act(async () => Promise.resolve());
    expect(closePlayer).toHaveBeenCalledTimes(1);
  });

  it("closes DvrModal on Escape without closing player", async () => {
    const closePlayer = vi.fn();

    function TestHost() {
      const [open, setOpen] = useState(true);
      return (
        <ShortcutsHarness closePlayer={closePlayer}>
          <DvrModal
            open={open}
            onClose={() => setOpen(false)}
            url="https://example.com/stream.m3u8"
            channelName="News"
            channelLogo={null}
            currentProgram={null}
            nextProgram={null}
          />
        </ShortcutsHarness>
      );
    }

    mount(<TestHost />);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    const ev1 = pressEscape();
    expect(ev1.defaultPrevented).toBe(true);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(closePlayer).not.toHaveBeenCalled();

    pressEscape();
    await act(async () => Promise.resolve());
    expect(closePlayer).toHaveBeenCalledTimes(1);
  });

  it("closes InlineSourceSwitcher before LiveChannelOverlay, and LiveChannelOverlay before player", async () => {
    const closePlayer = vi.fn();

    function TestHost() {
      const liveOverlay = useLiveChannelOverlay({
        src: LIVE_SRC,
        replacePlayerSrc: vi.fn(),
      });
      const [initialized, setInitialized] = useState(false);
      if (!initialized) {
        setInitialized(true);
        liveOverlay.setOpen(true);
      }
      return (
        <ShortcutsHarness closePlayer={closePlayer}>
          {liveOverlay.open && liveOverlay.activeSource && (
            <LiveChannelOverlay
              source={liveOverlay.activeSource}
              sources={liveOverlay.availableSources}
              onSelectSource={liveOverlay.selectSource}
              currentChannelId={liveOverlay.currentChannelId}
              onSwitch={liveOverlay.switchChannel}
              onClose={() => liveOverlay.setOpen(false)}
              group={liveOverlay.group}
              setGroup={liveOverlay.setGroup}
              query={liveOverlay.query}
              setQuery={liveOverlay.setQuery}
            />
          )}
        </ShortcutsHarness>
      );
    }

    mount(<TestHost />);
    const switcherBtn = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Playlist One"),
    )!;
    expect(switcherBtn).toBeTruthy();

    // Open InlineSourceSwitcher
    act(() => {
      switcherBtn.click();
    });
    expect(document.body.textContent).toContain("Browse provider");

    // 1st Escape: closes InlineSourceSwitcher only
    const ev1 = pressEscape();
    expect(ev1.defaultPrevented).toBe(true);
    expect(document.body.textContent).not.toContain("Browse provider");
    expect(document.querySelector('input[type="text"]')).not.toBeNull();
    expect(closePlayer).not.toHaveBeenCalled();

    // 2nd Escape: closes LiveChannelOverlay only
    const ev2 = pressEscape();
    expect(ev2.defaultPrevented).toBe(true);
    expect(document.querySelector('input[type="text"]')).toBeNull();
    expect(closePlayer).not.toHaveBeenCalled();

    // 3rd Escape: closes player
    pressEscape();
    await act(async () => Promise.resolve());
    expect(closePlayer).toHaveBeenCalledTimes(1);
  });

  it("closes nested FontMenu, AdvancedMenu, and ColorPopoverTrigger before SubStyleBar, and SubStyleBar before player", async () => {
    const closePlayer = vi.fn();

    function TestHost() {
      const barOpen = useStyleBarOpen();
      return (
        <ShortcutsHarness closePlayer={closePlayer}>
          <div data-testid="bar-open">{String(barOpen)}</div>
          <SubStyleBar />
        </ShortcutsHarness>
      );
    }

    mount(<TestHost />);

    // 1) FontMenu -> SubStyleBar
    act(() => openStyleBar());
    expect(document.querySelector('[role="toolbar"]')).not.toBeNull();
    const fontBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Inter"))!;
    act(() => fontBtn.click());
    expect(document.body.textContent).toContain("Rounded");

    pressEscape();
    expect(document.body.textContent).not.toContain("Rounded");
    expect(document.querySelector('[role="toolbar"]')).not.toBeNull();
    expect(closePlayer).not.toHaveBeenCalled();

    // 2) AdvancedMenu -> SubStyleBar
    const advBtn = document.querySelector<HTMLButtonElement>('button[aria-label="More subtitle options"]')!;
    act(() => advBtn.click());
    expect(document.body.textContent).toContain("Override embedded styles");

    pressEscape();
    expect(document.body.textContent).not.toContain("Override embedded styles");
    expect(document.querySelector('[role="toolbar"]')).not.toBeNull();
    expect(closePlayer).not.toHaveBeenCalled();

    // 3) ColorPopoverTrigger -> SubStyleBar -> player
    const colorBtns = [...document.querySelectorAll<HTMLButtonElement>('button[type="button"]')];
    const colorTrigger = colorBtns.find((b) => !b.getAttribute("aria-label") && b.querySelector("span[aria-hidden]"))!;
    act(() => colorTrigger.click());
    expect(document.body.textContent).toContain("click swatch or drag");

    pressEscape();
    expect(document.body.textContent).not.toContain("click swatch or drag");
    expect(document.querySelector('[role="toolbar"]')).not.toBeNull();
    expect(closePlayer).not.toHaveBeenCalled();

    // Now Escape closes SubStyleBar
    pressEscape();
    expect(document.querySelector('[role="toolbar"]')).toBeNull();
    expect(closePlayer).not.toHaveBeenCalled();

    // Next Escape closes player
    pressEscape();
    await act(async () => Promise.resolve());
    expect(closePlayer).toHaveBeenCalledTimes(1);
  });

  it("closes SubSyncBar on Escape without closing player", async () => {
    const closePlayer = vi.fn();

    function TestHost() {
      const syncOpen = useSyncBarOpen();
      return (
        <ShortcutsHarness closePlayer={closePlayer}>
          <div data-testid="sync-open">{String(syncOpen)}</div>
          <SubSyncBar delaySec={0} onDelay={vi.fn()} />
        </ShortcutsHarness>
      );
    }

    mount(<TestHost />);
    act(() => openSyncBar());
    expect(document.querySelector("[data-subtitle-sync]")).not.toBeNull();

    const ev1 = pressEscape();
    expect(ev1.defaultPrevented).toBe(true);
    expect(document.querySelector("[data-subtitle-sync]")).toBeNull();
    expect(closePlayer).not.toHaveBeenCalled();

    pressEscape();
    await act(async () => Promise.resolve());
    expect(closePlayer).toHaveBeenCalledTimes(1);
  });

  it("closes CastMenu on Escape without closing player", async () => {
    const closePlayer = vi.fn();

    function TestHost() {
      const [open, setOpen] = useState(true);
      return (
        <ShortcutsHarness closePlayer={closePlayer}>
          <CastMenu
            open={open}
            anchor={null}
            onClose={() => setOpen(false)}
            onPick={vi.fn()}
            hasActiveSub={false}
            burnSubsOnTv={false}
            setBurnSubsOnTv={vi.fn()}
          />
        </ShortcutsHarness>
      );
    }

    await act(async () => {
      mount(<TestHost />);
    });
    expect(document.body.textContent).toContain("Cast to TV or speaker");

    const ev1 = pressEscape();
    expect(ev1.defaultPrevented).toBe(true);
    expect(document.body.textContent).not.toContain("Cast to TV or speaker");
    expect(closePlayer).not.toHaveBeenCalled();

    pressEscape();
    await act(async () => Promise.resolve());
    expect(closePlayer).toHaveBeenCalledTimes(1);
  });

  it("closes MobileMoreSheet on Escape without closing player", async () => {
    vi.useFakeTimers();
    const closePlayer = vi.fn();

    function TestHost() {
      const [open, setOpen] = useState(true);
      return (
        <ShortcutsHarness closePlayer={closePlayer}>
          {open && <MobileMoreSheet ctx={CONTROL_CTX} onClose={() => setOpen(false)} />}
        </ShortcutsHarness>
      );
    }

    mount(<TestHost />);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    const ev1 = pressEscape();
    expect(ev1.defaultPrevented).toBe(true);
    expect(closePlayer).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(closePlayer).not.toHaveBeenCalled();

    pressEscape();
    await act(async () => Promise.resolve());
    expect(closePlayer).toHaveBeenCalledTimes(1);
  });
});

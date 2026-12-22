// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "@/components/command-palette";
import { SearchHotkey } from "@/components/search/search-hotkey";
import { isProfileCurfewLocked } from "@/components/curfew-guard";
import { saveCurfew } from "@/lib/curfew";
import { createList, readLists } from "@/lib/custom-lists";
import { dismissCwById, isCwDismissedId } from "@/lib/cw-dismiss";
import { getVote, setVote } from "@/lib/feed/preferences";
import { trackEvent, getStore, clearStore } from "@/lib/discover/store";
import { lumaBackupKey, lumaStorageKey, lumaStore } from "@/lib/luma";
import { enqueueStremioOutbox, listOutboxEntries } from "@/lib/continuity";
import { useProfiles, type Profile } from "@/lib/profiles";
import { ParentalProvider } from "@/lib/parental";
import { MobileShell, setPlusOpen } from "@/mobile/shell";
import { filterKidsSafe } from "@/views/kids/kids-filter";
import { readResumeEntry } from "@/lib/resume";
import { localCwEntry } from "@/lib/local-cw";
import { isMovieWatchedLocal } from "@/lib/movie-watched";
import { readPlayback } from "@/lib/playback-history";
import { manualWatchedState } from "@/lib/manual-watched";
import { setPlaybackClock } from "@/lib/player/playback-clock";
import { useResumeAutosave } from "@/views/player/hooks/use-resume-autosave";
import { usePlayerExit } from "@/views/player/hooks/use-player-exit";
import { useStremioSync } from "@/views/player/hooks/use-stremio-sync";
import { useTraktScrobble } from "@/lib/trakt/scrobble-hook";
import { useSimklScrobble } from "@/lib/simkl/scrobble-hook";
import { useDiscordPresence } from "@/lib/discord/use-discord-presence";
import { emptySnapshot } from "@/lib/player/bridge";
import type { PlayerSrc } from "@/lib/view";

const mocks = vi.hoisted(() => ({
  view: {
    topKind: "home",
    setView: vi.fn(),
    openSettings: vi.fn(),
    openPlayer: vi.fn(),
    openPicker: vi.fn(),
    openCollections: vi.fn(),
    openQueue: vi.fn(),
    openStats: vi.fn(),
    openSalons: vi.fn(),
    openDownloads: vi.fn(),
    openFilter: vi.fn(),
    player: null,
  },
  search: { open: false, setOpen: vi.fn(), clear: vi.fn() },
  parental: {
    locked: false,
    hiddenTabs: {
      discover: false,
      movies: false,
      shows: false,
      anime: false,
      sports: false,
      liveTv: false,
      calendar: false,
      library: false,
      addons: false,
    },
  },
  activeProfile: { id: "primary", isPrimary: true, kid: null } as Profile | null,
  settings: {
    harborAvatar: null as string | null,
    hideContent: { anime: false, liveTv: false, sports: false, adult: true },
    hotkeys: {} as Record<string, string>,
    anilistAutoSync: true,
    malAutoSync: true,
    simklScrobbleEnabled: true,
    pauseListStatusOnPause: true,
    discordRichPresence: true,
    discordHideTitle: false,
    discordShowWhenPaused: true,
    discordShowWhenBrowsing: true,
    discordShowPoster: true,
    discordShowTimestamp: true,
    discordShowPartyJoin: false,
    togetherRelayUrl: "",
    tmdbKey: "",
  },
  libraryGetOne: vi.fn(async () => null),
  libraryPut: vi.fn(async () => {}),
  traktScrobble: vi.fn(),
  simklScrobble: vi.fn(async () => {}),
  configureDiscord: vi.fn(),
  setBrowsePresence: vi.fn(),
  setPartyPresence: vi.fn(),
  markAnimeWatching: vi.fn(async () => {}),
  syncAnimeProgress: vi.fn(async () => {}),
  markMalWatching: vi.fn(async () => {}),
  syncMalProgress: vi.fn(async () => {}),
}));

vi.mock("@/lib/view", () => ({ useView: () => mocks.view }));
vi.mock("@/lib/search-context", () => ({ useSearch: () => mocks.search }));
vi.mock("@/lib/i18n", () => ({ useT: () => (k: string) => k }));
vi.mock("@/lib/platform", () => ({
  isMacDesktop: () => true,
  hasNativeDesktopUx: () => true,
  desktopUx: () => "mac",
  hasDesktopFeatures: () => true,
}));
vi.mock("@/lib/platform-capabilities", () => ({
  currentPlatformCapabilities: () => ({ nativeDownloads: true, salons: true, iptv: true }),
}));
vi.mock("@/lib/download/downloads-store", () => ({
  downloadSnapshot: () => [
    { id: "dl-1", title: "Offline Movie", path: "/tmp/offline.mkv", status: "done" },
  ],
  useActiveDownloadCount: () => 0,
}));
vi.mock("@/lib/download/offline-playback", () => ({ validatedDownloadSource: vi.fn() }));
vi.mock("@/lib/settings", () => ({ useSettings: () => ({ settings: mocks.settings }) }));
vi.mock("@/lib/stremio", async (orig) => {
  const actual = await orig<typeof import("@/lib/stremio")>();
  return {
    ...actual,
    libraryGetOne: mocks.libraryGetOne,
    libraryPut: mocks.libraryPut,
  };
});
vi.mock("@/lib/trakt/provider", () => ({
  useTrakt: () => ({
    isConnected: true,
    resolveTarget: () => ({ kind: "movie", ids: { imdb: "tt0133093" } }),
    scrobble: mocks.traktScrobble,
  }),
}));
vi.mock("@/lib/simkl/provider", () => ({
  useSimkl: () => ({ isConnected: true }),
}));
vi.mock("@/lib/simkl/scrobble", () => ({
  simklScrobble: mocks.simklScrobble,
  buildBody: vi.fn(() => ({ movie: { ids: { imdb: "tt0133093" } } })),
}));
vi.mock("@/lib/discord/presence", () => ({
  configureDiscord: mocks.configureDiscord,
  setBrowsePresence: mocks.setBrowsePresence,
  setPartyPresence: mocks.setPartyPresence,
}));
vi.mock("@/lib/discord/activity-hint", () => ({ useActivityHint: () => null }));
vi.mock("@/lib/together/provider", () => ({
  useTogether: () => ({ snapshot: { state: "idle", room: null, participants: [] } }),
}));
vi.mock("@/lib/anilist/sync", () => ({
  markAnimeWatching: mocks.markAnimeWatching,
  syncAnimeProgress: mocks.syncAnimeProgress,
}));
vi.mock("@/lib/mal/sync", () => ({
  markMalWatching: mocks.markMalWatching,
  syncMalProgress: mocks.syncMalProgress,
}));
vi.mock("@/mobile/mac-now-playing", () => ({
  MacNowPlayingBar: () => null,
  MacRemoteSheet: () => null,
}));
vi.mock("@/mobile/together-sheet", () => ({ MobileTogetherSheet: () => null }));
vi.mock("@/mobile/haptics", () => ({ haptic: vi.fn() }));
vi.mock("@/chrome/sidebar/profile-chip", () => ({
  ProfileAvatar: () => <span data-testid="avatar" />,
}));
vi.mock("@/lib/parental", async (orig) => {
  const actual = await orig<typeof import("@/lib/parental")>();
  return {
    ...actual,
    useParental: () => mocks.parental,
  };
});
vi.mock("@/lib/profiles", async (orig) => {
  const actual = await orig<typeof import("@/lib/profiles")>();
  return {
    ...actual,
    useProfiles: () => ({
      ...actual,
      profiles: mocks.activeProfile ? [mocks.activeProfile] : [],
      activeId: mocks.activeProfile?.id ?? null,
      activeProfile: mocks.activeProfile,
      pickerOpen: false,
      pickerView: { kind: "list" as const },
      openPicker: vi.fn(),
      setPickerView: vi.fn(),
      closePicker: vi.fn(),
      selectProfile: vi.fn(),
      sessionUnlockedIds: new Set<string>(),
      clearSessionUnlock: vi.fn(),
      createProfile: vi.fn(),
      updateProfile: vi.fn(),
      deleteProfile: vi.fn(),
    }),
  };
});

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  mocks.parental.locked = false;
  mocks.parental.hiddenTabs = {
    discover: false,
    movies: false,
    shows: false,
    anime: false,
    sports: false,
    liveTv: false,
    calendar: false,
    library: false,
    addons: false,
  };
  mocks.activeProfile = {
    id: "primary",
    name: "Main",
    avatar: null,
    color: "#7dd3fc",
    isPrimary: true,
    shareStremioWith: null,
    passwordHash: null,
    hideContent: null,
    lockedTabs: null,
    kid: null,
    createdAt: 1,
  };
  mocks.settings.hideContent = { anime: false, liveTv: false, sports: false, adult: true };
  lumaStore("default").setRememberActivity(true);
  lumaStore("primary").setRememberActivity(true);
  setPlaybackClock(0, 0);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => {
    setPlusOpen(false);
    root.unmount();
  });
  host.remove();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  vi.unstubAllGlobals();
});

describe("P0-D1 parental & kid non-bypass", () => {
  it("blocks Settings, Downloads, locked tabs, and shortcuts in CommandPalette when parental locked", () => {
    mocks.parental.locked = true;
    mocks.parental.hiddenTabs.addons = true;
    mocks.parental.hiddenTabs.library = true;
    mocks.parental.hiddenTabs.anime = true;

    act(() => root.render(<CommandPalette />));

    // Cmd+, (Settings) and Cmd+J (Downloads) must be blocked when locked + library hidden
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", metaKey: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", metaKey: true, bubbles: true }));
    });
    expect(mocks.view.openSettings).not.toHaveBeenCalled();
    expect(mocks.view.setView).not.toHaveBeenCalled();

    // Open CommandPalette with Cmd+K
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }));
    });
    const labels = [...document.querySelectorAll('[role="option"]')].map((el) => el.textContent ?? "");
    expect(labels.some((l) => l.includes("nav.settings"))).toBe(false);
    expect(labels.some((l) => l.includes("nav.addons"))).toBe(false);
    expect(labels.some((l) => l.includes("nav.library"))).toBe(false);
    expect(labels.some((l) => l.includes("nav.downloads"))).toBe(false);
    expect(labels.some((l) => l.includes("nav.anime"))).toBe(false);
    expect(labels.some((l) => l.includes("nav.movies"))).toBe(true);
  });

  it("blocks CommandPalette and SearchHotkey completely in Kid mode and under curfew", () => {
    mocks.activeProfile = {
      ...mocks.activeProfile!,
      kid: { age: 7, curfewMinutes: 30, parentPinHash: "hash" },
    };
    act(() =>
      root.render(
        <>
          <CommandPalette />
          <SearchHotkey />
        </>,
      ),
    );
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", metaKey: true, bubbles: true }));
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(mocks.search.setOpen).not.toHaveBeenCalled();

    // Verify curfew helper flags locked once limit is reached
    saveCurfew("primary", { date: new Date().toISOString().slice(0, 10).replace(/-0/g, "-"), seconds: 1800, unlocked: false });
    const today = (() => {
      const d = new Date();
      return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    })();
    saveCurfew("primary", { date: today, seconds: 1800, unlocked: false });
    expect(isProfileCurfewLocked(mocks.activeProfile)).toBe(true);
  });

  it("filters locked tabs, Settings, and hidden categories in Android MobileShell MenuScreen", () => {
    mocks.parental.locked = true;
    mocks.parental.hiddenTabs.anime = true;
    mocks.parental.hiddenTabs.addons = true;
    mocks.parental.hiddenTabs.movies = true;
    mocks.settings.hideContent.sports = true;

    act(() => root.render(<MobileShell />));
    const menuBtn = [...host.querySelectorAll("button")].find((b) => b.textContent === "Menu");
    expect(menuBtn).toBeDefined();
    act(() => menuBtn!.click());

    const menu = host.querySelector("[data-vayra-plus]");
    const labels = [...(menu?.querySelectorAll("button") ?? [])].map((b) => b.textContent);
    expect(labels).not.toContain("nav.anime");
    expect(labels).not.toContain("nav.addons");
    expect(labels).not.toContain("nav.movies");
    expect(labels).not.toContain("nav.sports");
    expect(labels).not.toContain("nav.settings");
    expect(labels).not.toContain("Animation");
    expect(labels).toContain("nav.shows");
  });

  it("hides Search and Menu tabs in MobileShell when Kid mode is active", () => {
    mocks.activeProfile = {
      ...mocks.activeProfile!,
      kid: { age: 6, curfewMinutes: null, parentPinHash: null },
    };
    act(() => root.render(<MobileShell />));
    const tabLabels = [...host.querySelectorAll("nav button")].map((b) => b.textContent);
    expect(tabLabels).not.toContain("Search");
    expect(tabLabels).not.toContain("Menu");
    expect(tabLabels).toContain("nav.home");
  });

  it("filters unsafe or non-family titles out of Kids recommendations", () => {
    const safe = filterKidsSafe([
      { id: "m1", type: "movie", name: "Toy Story", genres: ["Animation", "Family"], releaseInfo: "1995" },
      { id: "m2", type: "movie", name: "Scary Cartoon", genres: ["Animation", "Horror"], releaseInfo: "2020" },
      { id: "m3", type: "movie", name: "Crime Drama", genres: ["Drama", "Crime"], releaseInfo: "2018" },
      { id: "m4", type: "movie", name: "Unknown Genre", releaseInfo: "2020" },
      { id: "m5", type: "movie", name: "Future Family", genres: ["Family"], releaseDate: "2099-01-01" },
    ]);
    expect(safe.map((m) => m.id)).toEqual(["m1"]);
  });
});

describe("P0-D1 true global Private Mode (rememberActivity = false)", () => {
  const MOVIE_SRC: PlayerSrc = {
    meta: { id: "tt0133093", type: "movie", name: "The Matrix" },
    url: "https://example.invalid/matrix.mp4",
    title: "The Matrix",
    streamRef: { addonId: "torrentio", quality: "1080p" },
  };
  const SERIES_SRC: PlayerSrc = {
    meta: { id: "kitsu:123", type: "anime", name: "Cowboy Bebop" },
    episode: { season: 1, episode: 2, name: "Stray Dog Strut" },
    url: "https://example.invalid/bebop-e2.mp4",
    title: "Cowboy Bebop S1E2",
    streamRef: { addonId: "torrentio", quality: "1080p" },
  };

  it("writes ZERO progress, history, scrobbles, discovery events, or Discord presence when rememberActivity is false", async () => {
    clearStore();
    lumaStore("default").setRememberActivity(false);
    lumaStore("primary").setRememberActivity(false);
    setPlaybackClock(1200, 1200); // 20 min into a 60 min video

    let closeFn!: () => Promise<void>;
    function Harness() {
      const snap = { ...emptySnapshot, status: "paused" as const, positionSec: 1200, durationSec: 3600 };
      const snapRef = useRef(snap);
      const bridgeRef = useRef(null);
      const castActiveRef = useRef(false);
      useResumeAutosave({ src: SERIES_SRC, snap, season: 1, episode: 2, authKey: "ak" });
      useStremioSync({
        src: MOVIE_SRC,
        snap,
        authKey: "ak",
        resolvedImdbId: "tt0133093",
        resolvedImdbVerified: true,
        resolutionSettled: true,
      });
      useTraktScrobble({ src: MOVIE_SRC, snap: { status: "playing", positionSec: 1200, durationSec: 3600 } });
      useSimklScrobble({ src: MOVIE_SRC, snap: { status: "playing", positionSec: 1200, durationSec: 3600 } });
      useDiscordPresence();
      const { closePlayer } = usePlayerExit({
        src: MOVIE_SRC,
        season: undefined,
        episode: undefined,
        snapRef,
        bridgeRef,
        liveUrl: MOVIE_SRC.url,
        liveStreamRef: MOVIE_SRC.streamRef,
        inRoom: false,
        isHost: false,
        instantPlay: false,
        captureExitSnapshot: async () => {},
        exitPip: async () => {},
        castActiveRef,
        stopCast: async () => {},
        publishState: vi.fn(),
        notifyHostLeaving: vi.fn(),
        clearInvite: vi.fn(),
        exitPlayback: vi.fn(),
        openPicker: vi.fn(),
      });
      closeFn = closePlayer;
      return null;
    }

    act(() => root.render(<Harness />));
    await act(async () => {
      await closeFn();
    });
    trackEvent("tt0133093", "play");

    // Verify ZERO local/cloud writes across all stores
    expect(readResumeEntry("tt0133093")).toBeNull();
    expect(readResumeEntry("kitsu:123", 1, 2)).toBeNull();
    expect(localCwEntry("tt0133093")).toBeNull();
    expect(localCwEntry("kitsu:123")).toBeNull();
    expect(isMovieWatchedLocal("tt0133093")).toBe(false);
    expect(manualWatchedState("kitsu:123", 1, 2)).toBeUndefined();
    expect(readPlayback("tt0133093")).toBeNull();
    expect(readPlayback("kitsu:123", 1, 2)).toBeNull();
    expect(lumaStore("default").getSnapshot().document.resumes).toEqual([]);
    expect(getStore().events).toEqual([]);
    expect(mocks.libraryPut).not.toHaveBeenCalled();
    expect(listOutboxEntries("default")).toEqual([]);
    expect(mocks.traktScrobble).not.toHaveBeenCalled();
    expect(mocks.simklScrobble).not.toHaveBeenCalled();
    expect(mocks.markAnimeWatching).not.toHaveBeenCalled();
    expect(mocks.markMalWatching).not.toHaveBeenCalled();
    expect(mocks.configureDiscord).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
  });
});

describe("P0-D1 profile cleanup and cache isolation", () => {
  it("removes LUMA, outbox, curfew, and scoped preference keys when deleting a secondary profile", async () => {
    const actualProfiles = await vi.importActual<typeof import("@/lib/profiles")>("@/lib/profiles");
    let api!: ReturnType<typeof useProfiles>;
    function Probe() {
      api = actualProfiles.useProfiles();
      return null;
    }
    act(() =>
      root.render(
        <actualProfiles.ProfilesProvider>
          <ParentalProvider>
            <Probe />
          </ParentalProvider>
        </actualProfiles.ProfilesProvider>,
      ),
    );
    let secondaryId = "";
    act(() => {
      const created = api.createProfile({ name: "Guest", color: "#60a5fa" });
      secondaryId = created.id;
    });
    act(() => {
      api.selectProfile(secondaryId);
    });
    // Populate secondary profile scoped stores + LUMA + outbox + curfew
    lumaStore(secondaryId).recordProgress({
      meta: { id: "tt0133093", type: "movie", name: "Matrix" },
      positionMs: 600_000,
      durationMs: 3_600_000,
      finished: false,
    });
    lumaStore(secondaryId).flushProgress();
    enqueueStremioOutbox(
      { _id: "tt0133093", type: "movie", name: "Matrix" } as never,
      { profileId: secondaryId },
    );
    saveCurfew(secondaryId, { date: "2026-12-22", seconds: 500, unlocked: false });
    dismissCwById("tt0133093");
    setVote("tt0133093", "up");
    createList("Guest List");

    expect(localStorage.getItem(lumaStorageKey(secondaryId))).not.toBeNull();
    expect(listOutboxEntries(secondaryId)).toHaveLength(1);
    expect(isCwDismissedId("tt0133093")).toBe(true);
    expect(getVote("tt0133093")).toBe("up");
    expect(readLists().map((l) => l.name)).toContain("Guest List");

    act(() => {
      api.deleteProfile(secondaryId);
    });

    const encoded = encodeURIComponent(secondaryId);
    expect(localStorage.getItem(lumaStorageKey(secondaryId))).toBeNull();
    expect(localStorage.getItem(lumaBackupKey(secondaryId))).toBeNull();
    expect(localStorage.getItem(`vayra.sync.outbox.v1.${encoded}`)).toBeNull();
    expect(localStorage.getItem(`harbor.curfew.${secondaryId}`)).toBeNull();
    expect(localStorage.getItem(`harbor.cw.dismissed.v1.profile.${encoded}`)).toBeNull();
    expect(localStorage.getItem(`harbor.feed-prefs.v2.profile.${encoded}`)).toBeNull();
    expect(localStorage.getItem(`harbor.customlists.v1.profile.${encoded}`)).toBeNull();
    // Primary profile caches were flushed back to primary's empty state
    expect(isCwDismissedId("tt0133093")).toBe(false);
    expect(getVote("tt0133093")).toBeNull();
    expect(readLists()).toEqual([]);
  });
});

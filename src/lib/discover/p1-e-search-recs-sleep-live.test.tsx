// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Meta } from "@/lib/cinemeta";
import type { PlayerBridge, PlayerSnapshot } from "@/lib/player/bridge";
import type { IptvChannel } from "@/lib/iptv/types";
import type { PlayerSrc } from "@/lib/view";
import type { TmdbDetail } from "@/lib/providers/tmdb";

const mocks = vi.hoisted(() => ({
  openMeta: vi.fn(),
  openPicker: vi.fn(),
  openPlayer: vi.fn(),
  openFilter: vi.fn(),
  resolveAddonChannelStream: vi.fn(),
  downloads: [] as Array<{
    id: string;
    metaId: string;
    aliases?: string[];
    status: string;
  }>,
  emitAppFeedback: vi.fn(),
  searchState: {
    open: true,
    query: "Soprano",
    status: "error" as "idle" | "typing" | "loading" | "done" | "error",
    sources: { tmdb: "error", cinemeta: "empty" } as Record<string, string>,
    results: {
      query: "Soprano",
      topMatch: null,
      movies: [],
      series: [],
      people: [],
      anime: [],
      liveTv: [],
      addons: [],
      addonGroups: [],
      intent: null,
    },
    recent: [],
    setOpen: vi.fn(),
    setQuery: vi.fn(),
    clear: vi.fn(),
    retry: vi.fn(),
    recordRecent: vi.fn(),
    removeRecent: vi.fn(),
    clearRecent: vi.fn(),
    restoreRecent: vi.fn(),
  },
}));

vi.mock("@/lib/i18n", () => ({
  t: (k: string, vars?: Record<string, string | number>) => {
    let out = k;
    for (const [name, val] of Object.entries(vars ?? {})) out = out.replaceAll(`{${name}}`, String(val));
    return out;
  },
  useT: () => (k: string, vars?: Record<string, string | number>) => {
    let out = k;
    for (const [name, val] of Object.entries(vars ?? {})) out = out.replaceAll(`{${name}}`, String(val));
    return out;
  },
}));

vi.mock("@/lib/view", () => ({
  useView: () => ({
    openMeta: mocks.openMeta,
    openPicker: mocks.openPicker,
    openPlayer: mocks.openPlayer,
    openFilter: mocks.openFilter,
  }),
}));

vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: { iptvPlaylists: [], tmdbKey: "", region: "US" },
    update: vi.fn(),
  }),
}));

vi.mock("@/lib/use-localized-overview", () => ({
  useLocalizedOverview: (m: Meta) => m.description ?? "",
}));

vi.mock("@/lib/download/downloads-store", () => ({
  downloadSnapshot: () => mocks.downloads,
}));

vi.mock("@/lib/app-feedback", () => ({
  emitAppFeedback: (...args: unknown[]) => mocks.emitAppFeedback(...args),
}));

vi.mock("@/lib/iptv/addon-guide", () => ({
  fetchAddonJson: vi.fn(),
  isAddonChannel: (ch: IptvChannel) => ch.url.startsWith("addon://"),
  resolveAddonChannelStream: (...args: unknown[]) => mocks.resolveAddonChannelStream(...args),
}));

vi.mock("@/lib/search-context", async (orig) => {
  const real = await orig<typeof import("@/lib/search-context")>();
  return {
    emptySearchOutcome: real.emptySearchOutcome,
    useSearch: () => mocks.searchState,
  };
});

vi.mock("@/components/search/empty-state", () => ({ EmptyState: () => null }));
vi.mock("@/components/search/anime-row", () => ({ AnimeRow: () => null }));
vi.mock("@/components/search/live-tv-row", () => ({ LiveTvRow: () => null }));
vi.mock("@/components/search/people-row", () => ({ PeopleRow: () => null }));
vi.mock("@/components/search/addon-hits", () => ({ AddonHits: () => null }));
vi.mock("@/components/search/addon-results", () => ({ AddonResults: () => null }));
vi.mock("@/components/search/web-search-button", () => ({ WebSearchButton: () => null }));
vi.mock("@/components/search/ai-search-section", () => ({ AiSearchSection: () => null }));
vi.mock("@/components/search/guide-modal", () => ({ GuideModal: () => null }));
vi.mock("@/components/search/magnet-card", () => ({ MagnetCard: () => null }));
vi.mock("@/components/search/url-card", () => ({ UrlCard: () => null }));

import { readPersonalTitleStatus } from "@/components/search/personal-state";
import { MetaList } from "@/components/search/meta-list";
import { TopMatch } from "@/components/search/top-match";
import { SearchOverlay } from "@/components/search/search-overlay";
import { saveLocalCw, clearLocalCw } from "@/lib/local-cw";
import { setMovieWatchedLocal } from "@/lib/movie-watched";
import { clearStore, getStore, trackEvent } from "@/lib/discover/store";
import { profileFromDetail, profileFromMeta } from "@/lib/discover/profile";
import { clearPersonLabels, findPersonIdByName, getPersonLabels, PEOPLE_TEMPLATES } from "@/lib/feed/daily-rows-people";
import { applyExclusions } from "@/lib/feed/daily-rows-select";
import { setVote } from "@/lib/feed/preferences";
import { rankMetasByAffinity } from "@/lib/feed/rank";
import { setPlaybackClock } from "@/lib/player/playback-clock";
import {
  shouldSuspendAutoAdvanceForSleep,
  useSleepTimer,
  type SleepTimerState,
} from "@/views/player/hooks/use-sleep-timer";
import { useLiveChannelOverlay } from "@/views/player/hooks/use-live-channel-overlay";
import { useLiveActions } from "@/views/live/hooks/use-live-actions";
import { redactDiagnosticsUrl } from "@/views/settings/player-panel/p2p-advanced-section";
import { useResumeAutosave } from "@/views/player/hooks/use-resume-autosave";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  localStorage.clear();
  clearStore();
  clearPersonLabels();
  mocks.downloads = [];
  setPlaybackClock(0, 0);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  document.body.innerHTML = "";
  clearLocalCw("tt0141842");
  clearLocalCw("tt0133093");
  setVote("tt_up", null);
  setVote("tt_down", null);
  vi.unstubAllGlobals();
});

describe("P1-E: Search personal state & partial-error mutual exclusion", () => {
  it("shows S1 E1 progress, Offline badge, and one-click sibling Resume button in MetaList and TopMatch", async () => {
    saveLocalCw({
      id: "tt0141842",
      type: "series",
      name: "The Sopranos",
      season: 1,
      episode: 1,
      positionMs: 23 * 60_000 + 14_000,
      durationMs: 60 * 60_000,
      t: Date.now(),
    });
    mocks.downloads = [{ id: "dl-1", metaId: "tmdb:tv:1398", aliases: ["tt0141842"], status: "done" }];

    const seriesMeta: Meta = {
      id: "tt0141842",
      type: "series",
      name: "The Sopranos",
      releaseInfo: "1999",
    };

    const status = readPersonalTitleStatus(seriesMeta);
    expect(status.inProgress).toMatchObject({ season: 1, episode: 1, pct: 39 });
    expect(status.offline).toBe(true);
    expect(status.watched).toBe(false);

    const onClose = vi.fn();
    await act(async () => {
      root!.render(
        <>
          <TopMatch match={{ kind: "series", popularity: 100, meta: seriesMeta }} onClose={onClose} />
          <MetaList title="Series" items={[seriesMeta]} onClose={onClose} />
        </>,
      );
    });

    // No nested <button> inside <button>.
    expect(document.querySelector("button button")).toBeNull();
    expect(document.body.textContent).toContain("S1 E1 · 39%");
    expect(document.body.textContent).toContain("Offline");

    const resumeButtons = Array.from(document.querySelectorAll("button")).filter((b) =>
      b.textContent?.includes("Resume"),
    );
    expect(resumeButtons.length).toBe(2);

    await act(async () => resumeButtons[1].click());
    expect(mocks.openPicker).toHaveBeenCalledWith(
      seriesMeta,
      { season: 1, episode: 1 },
      { autoPlay: true, resume: true },
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("shows Watched status for locally completed movies", () => {
    setMovieWatchedLocal("tt0133093", true);
    const status = readPersonalTitleStatus({ id: "tt0133093", type: "movie" });
    expect(status.watched).toBe(true);
    expect(status.inProgress).toBeNull();
  });

  it("never renders 'No matches' alongside the partial-outage error banner", async () => {
    mocks.searchState.status = "error";
    mocks.searchState.sources = { tmdb: "error", cinemeta: "empty" };

    await act(async () => {
      root!.render(<SearchOverlay />);
    });

    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Some sources did not respond");
    expect(document.body.textContent).not.toContain('No matches for "Soprano"');
  });
});

describe("P1-E: Recommendations pipeline integrity", () => {
  it("keeps upvoted titles in feed while excluding downvoted titles", () => {
    setVote("tt_up", "up");
    setVote("tt_down", "down");
    const metas: Meta[] = [
      { id: "tt_up", type: "movie", name: "Upvoted Film", poster: "p1.jpg" },
      { id: "tt_down", type: "movie", name: "Downvoted Film", poster: "p2.jpg" },
      { id: "tt_neutral", type: "movie", name: "Neutral Film", poster: "p3.jpg" },
    ];
    const filtered = applyExclusions(metas);
    expect(filtered.map((m) => m.id)).toEqual(["tt_up", "tt_neutral"]);
  });

  it("populates person labels from profileFromDetail and uses cast/director/language affinity in ranking", () => {
    const detail = {
      kind: "movie",
      id: 438631,
      imdbId: "tt1160419",
      title: "Dune",
      originalTitle: "Dune",
      tagline: "",
      overview: "",
      year: "2021",
      voteCount: 5000,
      status: "Released",
      genres: ["Sci-Fi"],
      originalLanguage: "FR",
      spokenLanguages: [],
      productionCountries: [],
      productionCompanies: [],
      networks: [],
      productionCompaniesRich: [],
      productionCountriesRich: [],
      spokenLanguagesRich: [],
      networksRich: [],
      trailerYtId: null,
      trailerCandidates: [],
      extraVideos: [],
      gallery: { backdrops: [], posters: [], logos: [] },
      cast: [{ id: 202, name: "Rebecca Ferguson", character: "Jessica" }],
      crew: [],
      directors: [{ id: 101, name: "Denis Villeneuve" }],
      writers: [],
      creators: [],
      producers: [],
      composer: [],
      cinematography: [],
      editor: [],
      recommendations: [],
      similar: [],
      seasons: [],
      numberOfSeasons: 0,
      numberOfEpisodes: 0,
      keywords: [555],
    } as unknown as TmdbDetail;

    const profile = profileFromDetail(detail);
    expect(getPersonLabels().get(101)).toBe("Denis Villeneuve");
    expect(findPersonIdByName("rebecca ferguson")).toBe(202);
    expect(profile.language).toBe("fr");

    trackEvent("tt1160419", "watched", profile);

    const metaProf = profileFromMeta({
      id: "tt2",
      type: "movie",
      name: "Arrival",
      originalLanguage: "FR",
      director: ["Denis Villeneuve"],
    });
    expect(metaProf.language).toBe("fr");
    expect(metaProf.directors).toEqual([101]);

    const directorRow = PEOPLE_TEMPLATES[0].expand(getStore().affinity, 1, {} as never)[0];
    expect(directorRow.title).toBe("More from Denis Villeneuve");

    const ranked = rankMetasByAffinity([
      { id: "tt_plain", type: "movie", name: "Unrelated", genres: ["Comedy"], releaseInfo: "2005", originalLanguage: "de" },
      {
        id: "tt_director",
        type: "movie",
        name: "Director Match",
        genres: ["Comedy"],
        releaseInfo: "2005",
        director: ["Denis Villeneuve"],
      },
    ]);
    expect(ranked[0].id).toBe("tt_director");
  });

  it("backfills sparse watchlist events once a richer profile for the same title is recorded", () => {
    trackEvent("tt0133093", "watchlist", profileFromMeta({ id: "tt0133093", type: "movie", name: "The Matrix" }));
    trackEvent("tt0133093", "open", {
      cast: [6384],
      directors: [9339],
      creators: [],
      genres: ["Sci-Fi", "Action"],
      keywords: [],
      decade: "1990s",
      language: "en",
    });

    const store = getStore();
    expect(store.affinity.genres["Sci-Fi"]).toBeGreaterThan(4);
    expect(store.affinity.directors[9339]).toBeGreaterThan(4);
  });

  it("does not record positive play affinity when playback fails with an error", async () => {
    const bridgeSnap: PlayerSnapshot = {
      status: "error",
      positionSec: 180,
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
      errorMessage: "Stream dropped",
      errorCode: "network",
    };

    const src: PlayerSrc = {
      meta: { id: "tt0141842", type: "series", name: "The Sopranos", genres: ["Crime", "Drama"] },
      episode: { season: 1, episode: 1 },
      url: "https://example.invalid/ep1.mp4",
      title: "The Sopranos",
    };

    function Harness({ snap }: { snap: PlayerSnapshot }) {
      useResumeAutosave({ src, snap, season: 1, episode: 1, authKey: null });
      return null;
    }

    vi.useFakeTimers();
    try {
      setPlaybackClock(150, 150);
      await act(async () => {
        root!.render(<Harness snap={{ ...bridgeSnap, status: "playing", errorCode: null, errorMessage: null }} />);
      });
      await act(async () => {
        vi.advanceTimersByTime(70_000);
      });
      // Now fail with error before 120s engagement completes OR during error persist.
      await act(async () => {
        root!.render(<Harness snap={bridgeSnap} />);
      });
      // Force unmount with error snapshot and >120s engagement already simulated via re-render.
      await act(async () => {
        root!.render(<Harness snap={{ ...bridgeSnap, status: "playing", errorCode: null, errorMessage: null }} />);
      });
      await act(async () => {
        vi.advanceTimersByTime(70_000);
      });
      // Immediately error before tick fires on playing, then unmount on error state.
      clearStore();
      await act(async () => {
        root!.render(<Harness snap={bridgeSnap} />);
      });
      expect(getStore().events.some((e) => e.id === "tt0141842" && e.kind === "play")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("P1-E: Sleep timer end_next_episode and source-switch resilience", () => {
  it("suspends auto-advance only for end_episode or final episode of end_next_episode", () => {
    expect(shouldSuspendAutoAdvanceForSleep({ kind: "off" })).toBe(false);
    expect(shouldSuspendAutoAdvanceForSleep({ kind: "minutes", total: 30, firesAt: Date.now() + 60_000 })).toBe(false);
    expect(shouldSuspendAutoAdvanceForSleep({ kind: "end_next_episode", remaining: 2 })).toBe(false);
    expect(shouldSuspendAutoAdvanceForSleep({ kind: "end_next_episode", remaining: 1 })).toBe(true);
    expect(shouldSuspendAutoAdvanceForSleep({ kind: "end_episode" })).toBe(true);
  });

  it("advances ep1 -> ep2 without pausing, ignores mid-episode stream switches, and pauses at end of ep2", async () => {
    const pause = vi.fn();
    const bridge = { pause } as unknown as PlayerBridge;
    let latest!: SleepTimerState;

    function Harness(props: { status: string; durationSec: number; srcUrl: string; episodeKey: string }) {
      const bridgeRef = useRef<PlayerBridge | null>(bridge);
      latest = useSleepTimer({ bridgeRef, ...props });
      return null;
    }

    await act(async () => {
      root!.render(<Harness status="playing" durationSec={1800} srcUrl="https://cdn/ep1-4k.mp4" episodeKey="tt1|s1e1" />);
    });
    await act(async () => {
      latest.set({ kind: "end_next_episode", remaining: 2 });
    });
    expect(latest.mode).toEqual({ kind: "end_next_episode", remaining: 2 });

    // Switching stream source mid-episode must NOT decrement or cancel the timer.
    await act(async () => {
      root!.render(<Harness status="playing" durationSec={1800} srcUrl="https://cdn/ep1-1080p.mp4" episodeKey="tt1|s1e1" />);
    });
    expect(latest.mode).toEqual({ kind: "end_next_episode", remaining: 2 });

    // Episode 1 ends: decrement 2 -> 1, do NOT pause, and do NOT double-decrement on re-render while still on ep1.
    setPlaybackClock(1800, 1800);
    await act(async () => {
      root!.render(<Harness status="ended" durationSec={1800} srcUrl="https://cdn/ep1-1080p.mp4" episodeKey="tt1|s1e1" />);
    });
    expect(latest.mode).toEqual({ kind: "end_next_episode", remaining: 1 });
    expect(pause).not.toHaveBeenCalled();

    // Advance to episode 2: remaining must stay 1 (already decremented at ep1 end).
    setPlaybackClock(0, 0);
    await act(async () => {
      root!.render(<Harness status="playing" durationSec={1800} srcUrl="https://cdn/ep2.mp4" episodeKey="tt1|s1e2" />);
    });
    expect(latest.mode).toEqual({ kind: "end_next_episode", remaining: 1 });

    // Episode 2 ends: pause playback and disarm timer.
    setPlaybackClock(1800, 1800);
    await act(async () => {
      root!.render(<Harness status="ended" durationSec={1800} srcUrl="https://cdn/ep2.mp4" episodeKey="tt1|s1e2" />);
    });
    expect(pause).toHaveBeenCalledTimes(1);
    expect(latest.mode).toEqual({ kind: "off" });
  });
});

describe("P1-E: Live TV channel zap race guard & P2P diagnostics redaction", () => {
  it("drops stale addon channel resolutions when zapping rapidly in player overlay and live view", async () => {
    const chA: IptvChannel = {
      id: "pl::a",
      tvgId: null,
      name: "Channel A",
      logo: null,
      group: "Sports",
      url: "addon://ch-a",
      catchupSource: null,
      durationSec: null,
      attrs: {},
    };
    const chB: IptvChannel = {
      id: "pl::b",
      tvgId: null,
      name: "Channel B",
      logo: null,
      group: "News",
      url: "addon://ch-b",
      catchupSource: null,
      durationSec: null,
      attrs: {},
    };

    const slowA = deferred<{ url: string; headers?: Record<string, string> } | null>();
    const fastB = deferred<{ url: string; headers?: Record<string, string> } | null>();
    mocks.resolveAddonChannelStream
      .mockReturnValueOnce(slowA.promise)
      .mockReturnValueOnce(fastB.promise);

    const replacePlayerSrc = vi.fn();
    let overlay!: ReturnType<typeof useLiveChannelOverlay>;

    function OverlayHarness() {
      overlay = useLiveChannelOverlay({
        src: { meta: { id: "iptv:pl::0", type: "tv", name: "Start" }, url: "https://start", title: "Start", isLive: true },
        replacePlayerSrc,
      });
      return null;
    }

    await act(async () => {
      root!.render(<OverlayHarness />);
    });

    await act(async () => {
      overlay.switchChannel(chA);
      overlay.switchChannel(chB);
    });

    await act(async () => {
      fastB.resolve({ url: "https://stream-b.m3u8" });
      await Promise.resolve();
    });
    expect(replacePlayerSrc).toHaveBeenCalledTimes(1);
    expect(replacePlayerSrc).toHaveBeenCalledWith(expect.objectContaining({ url: "https://stream-b.m3u8" }));

    // Late resolution of Channel A must be ignored.
    await act(async () => {
      slowA.resolve({ url: "https://stream-a.m3u8" });
      await Promise.resolve();
    });
    expect(replacePlayerSrc).toHaveBeenCalledTimes(1);

    // Same zap race guard in useLiveActions.
    const slowA2 = deferred<{ url: string; headers?: Record<string, string> } | null>();
    const fastB2 = deferred<{ url: string; headers?: Record<string, string> } | null>();
    mocks.resolveAddonChannelStream
      .mockReturnValueOnce(slowA2.promise)
      .mockReturnValueOnce(fastB2.promise);

    let liveActions!: ReturnType<typeof useLiveActions>;
    function LiveHarness() {
      liveActions = useLiveActions({ epg: null, activeId: null, playlist: null });
      return null;
    }
    await act(async () => {
      root!.render(<LiveHarness />);
    });
    await act(async () => {
      liveActions.handlePlay(chA);
      liveActions.handlePlay(chB);
    });
    await act(async () => {
      fastB2.resolve({ url: "https://live-b.m3u8" });
      await Promise.resolve();
    });
    await act(async () => {
      slowA2.resolve(null);
      await Promise.resolve();
    });
    expect(mocks.openPlayer).toHaveBeenCalledTimes(1);
    expect(mocks.openPlayer).toHaveBeenCalledWith(expect.objectContaining({ url: "https://live-b.m3u8" }));
    expect(mocks.emitAppFeedback).not.toHaveBeenCalled();
  });

  it("redacts credentials, paths, queries, and hashes from remoteStreamServerUrl diagnostics", () => {
    expect(redactDiagnosticsUrl("")).toBeNull();
    expect(redactDiagnosticsUrl(null)).toBeNull();
    expect(redactDiagnosticsUrl("https://relay.example.com/")).toBe("https://relay.example.com");
    expect(redactDiagnosticsUrl("https://alice:s3cr3t@relay.example.com:8443/private/token?auth=xyz#frag")).toBe(
      "https://relay.example.com:8443 (redacted)",
    );
    expect(redactDiagnosticsUrl("not-a-url-secret")).toBe("[configured (redacted)]");
  });
});

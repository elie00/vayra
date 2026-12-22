// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { manualWatchedState } from "@/lib/manual-watched";
import { recallSeriesSeason } from "@/lib/season-memory";
import { parseStream } from "@/lib/streams/parser/parser-stream";
import type { ScoredStream } from "@/lib/streams/types";
import type { Meta } from "@/lib/cinemeta";

const mocks = vi.hoisted(() => ({
  openPicker: vi.fn(),
  openFilter: vi.fn(),
  openPlayer: vi.fn(),
  openAddonDetail: vi.fn(),
  sendToMac: vi.fn(),
  startConnect: vi.fn(),
  connectFirewall: vi.fn(),
  connectStatus: vi.fn(),
  rotateConnect: vi.fn(),
  revokeConnectPhone: vi.fn(),
  tmdbSeasonEpisodes: vi.fn(),
  searchState: {
    open: true,
    setOpen: vi.fn(),
    query: "sports",
    setQuery: vi.fn(),
    results: null as unknown,
    status: "done" as const,
    sources: [],
    clear: vi.fn(),
    retry: vi.fn(),
    recent: [] as string[],
    recordRecent: vi.fn(),
    removeRecent: vi.fn(),
    clearRecent: vi.fn(),
  },
}));

vi.mock("qrcode", () => ({ default: { toDataURL: vi.fn().mockResolvedValue("data:image/png;base64,AA") } }));
vi.mock("@/lib/i18n", () => ({
  t: (s: string, v?: Record<string, unknown>) =>
    v ? s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? "")) : s,
  useT: () => (s: string, v?: Record<string, unknown>) =>
    v ? s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? "")) : s,
  getUiLanguage: () => "en",
}));
vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: {
      tmdbKey: "k",
      instantPlay: false,
      preferredLanguages: ["French"],
      connectEnabled: true,
      hideSpoilers: false,
      spoilerHideThumbnails: false,
      spoilerHideTitles: false,
      spoilerHideDescriptions: false,
    },
    update: vi.fn(),
  }),
}));
vi.mock("@/lib/view", () => ({
  useView: () => ({
    openPicker: mocks.openPicker,
    openFilter: mocks.openFilter,
    openPlayer: mocks.openPlayer,
    openAddonDetail: mocks.openAddonDetail,
    openMeta: vi.fn(),
  }),
}));
vi.mock("@/lib/connect/link", () => ({
  useLinkStatus: () => ({
    mac: { name: "MacBook Pro", deviceId: "mac-1", address: "192.168.1.10" },
    connected: true,
    state: null,
    addons: null,
    history: null,
  }),
  sendToMac: mocks.sendToMac,
}));
vi.mock("@/lib/connect/host", () => ({
  startConnect: mocks.startConnect,
  connectFirewall: mocks.connectFirewall,
  connectStatus: mocks.connectStatus,
  rotateConnect: mocks.rotateConnect,
  revokeConnectPhone: mocks.revokeConnectPhone,
}));
vi.mock("@/lib/providers/tmdb", () => ({
  tmdbSeasonEpisodes: mocks.tmdbSeasonEpisodes,
}));
vi.mock("@/lib/cinemeta", () => ({
  topMovies: vi.fn().mockResolvedValue([]),
  topSeries: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/lib/search-context", () => ({
  useSearch: () => mocks.searchState,
  emptySearchOutcome: () => "no-match",
}));
vi.mock("@/lib/download/downloads-store", () => ({
  activeDownloadFor: () => null,
  pauseDownload: vi.fn(),
  resumeDownload: vi.fn(),
  useDownloads: () => [],
}));
vi.mock("@/lib/media-favorites", () => ({
  useOptionalMediaFavorites: () => null,
}));
vi.mock("@/lib/platform-capabilities", () => ({
  currentPlatformCapabilities: () => ({ nativeDownloads: false }),
}));
vi.mock("@/views/detail/episode-download-button", () => ({
  EpisodeDownloadButton: () => null,
}));
vi.mock("@/views/detail/series-episodes/use-watched-sets", () => ({
  useWatchedSets: () => ({ traktWatched: new Set<string>(), simklWatched: new Set<string>() }),
}));
vi.mock("@/lib/offline-episodes", () => ({
  mergeCachedSeasonEpisodes: vi.fn(),
}));
vi.mock("./haptics", () => ({ haptic: vi.fn() }));
vi.mock("./meta-preview", () => ({ previewMeta: vi.fn() }));
vi.mock("@/views/play-picker/backdrop-layer", () => ({ BackdropLayer: () => null }));
vi.mock("@/views/play-picker/download-presets-strip", () => ({ DownloadPresetsStrip: () => null }));

import { MobileDetail } from "./detail";
import { MobileSearch } from "./search";
import { MobilePlayPicker } from "./play-picker";
import { ConnectRow } from "@/views/settings/connect-row";

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  mocks.openPicker.mockReset();
  mocks.openFilter.mockReset();
  mocks.openPlayer.mockReset();
  mocks.openAddonDetail.mockReset();
  mocks.sendToMac.mockReset().mockResolvedValue(undefined);
  mocks.startConnect.mockReset().mockResolvedValue({
    name: "MacBook Pro",
    address: "192.168.1.10:11472",
    pairingUrl: "vayra://connect?x=1",
  });
  mocks.connectFirewall.mockReset().mockResolvedValue("open");
  mocks.connectStatus.mockReset().mockResolvedValue({
    running: true,
    phones: [
      { deviceId: "pixel-a", name: "Pixel A", platform: "android" },
      { deviceId: "pixel-b", name: "Pixel B", platform: "android" },
    ],
  });
  mocks.revokeConnectPhone.mockReset().mockResolvedValue(true);
  mocks.tmdbSeasonEpisodes.mockReset().mockResolvedValue([
    { id: 101, seasonNumber: 2, episodeNumber: 1, name: "Guy Walks Into a Psychiatrist's Office", overview: "S2E1", runtime: 55, stillPath: null, airDate: "2000-01-16", voteAverage: 8.5 },
  ]);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount());
    root = null;
  }
  host?.remove();
  host = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("P1-D Android parity & VAYRA Connect", () => {
  it("mounts PlayOnMacButton, honors resumeSeason, saves season memory, and toggles episode watched in MobileDetail", async () => {
    const meta: Meta = { id: "tt0141842", type: "series", name: "The Sopranos" };
    await act(async () => {
      root!.render(
        <MobileDetail
          meta={meta}
          playMeta={meta}
          title="The Sopranos"
          overview="Mob boss therapy."
          isSeries
          isAnime={false}
          detail={{
            id: 1398,
            kind: "tv",
            imdbId: "tt0141842",
            title: "The Sopranos",
            overview: "Mob boss therapy.",
            seasons: [
              { seasonNumber: 1, name: "Season 1", episodeCount: 13 },
              { seasonNumber: 2, name: "Season 2", episodeCount: 13 },
            ],
            cast: [],
          } as never}
          recommendations={[]}
          similar={[]}
          stremioWatched={new Set()}
          resumeSeason={2}
          resumeEpisode={1}
          animeEpisodes={[]}
          franchise={[]}
          animeCanonicalId={null}
          inWatchlist={false}
          onToggleWatchlist={vi.fn()}
          onPlay={vi.fn()}
          playLabel="Resume S2 · E1"
          trailerCandidate={null}
        />,
      );
    });

    // PlayOnMacButton is mounted and forwards the exact resumed episode.
    const macBtn = host!.querySelector<HTMLButtonElement>('button[aria-label="Play on MacBook Pro"]');
    expect(macBtn).toBeTruthy();
    await act(async () => { macBtn?.click(); });
    expect(mocks.sendToMac).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "load",
        meta: expect.objectContaining({ id: "tt0141842" }),
        episode: { season: 2, episode: 1 },
      }),
    );

    // Season 2 was fetched from resumeSeason=2; switching to Season 1 remembers it.
    expect(mocks.tmdbSeasonEpisodes).toHaveBeenCalledWith("k", 1398, 2);
    const s1Btn = Array.from(host!.querySelectorAll("button")).find((b) => b.textContent === "Season 1");
    await act(async () => { s1Btn?.click(); });
    expect(recallSeriesSeason("tt0141842")).toBe(1);

    // Toggle watched on S2E1 (or returned episode) updates manual-watched state.
    const watchBtn = host!.querySelector<HTMLButtonElement>('button[aria-label="Mark as watched"]');
    expect(watchBtn).toBeTruthy();
    await act(async () => { watchBtn?.click(); });
    expect(manualWatchedState("tt0141842", 2, 1)).toBe(true);
  });

  it("renders intent, liveTv, and addon results in MobileSearch without showing No matches", async () => {
    mocks.searchState.results = {
      topMatch: null,
      movies: [],
      series: [],
      anime: [],
      people: [],
      liveTv: [{ channelId: "ch1", name: "beIN Sports 1", url: "http://live.invalid/1.m3u8", group: "Sports" }],
      addons: [{ id: "torrentio", name: "Torrentio", installed: true, description: "Streams" }],
      addonGroups: [],
      intent: { kind: "genre", mediaType: "movie", genre: "Action", label: "Browse Action movies" },
    };

    await act(async () => {
      root!.render(<MobileSearch />);
    });

    expect(document.body.textContent).toContain("Browse Action movies");
    expect(document.body.textContent).toContain("beIN Sports 1");
    expect(document.body.textContent).toContain("Torrentio");
    expect(document.body.textContent).not.toContain('No matches for "sports"');
  });

  it("passes preferredLanguages to SourceRow items in MobilePlayPicker", async () => {
    const mk = (title: string): ScoredStream => ({
      ...parseStream({ addonId: "a", addonName: "Addon", title }),
      score: 100,
      reasons: [],
      tier: "1080p",
    });
    const best = mk("Movie.2024.1080p.ENG.WEB-DL");
    const frOther = mk("Movie.2024.1080p.TRUEFRENCH.WEB-DL");

    await act(async () => {
      root!.render(
        <MobilePlayPicker
          meta={{ id: "tt1", type: "movie", name: "Movie" }}
          onBack={vi.fn()}
          onRefresh={vi.fn()}
          refreshing={false}
          best={best}
          streams={[best, frOther]}
          searching={false}
          stillSearching={0}
          failedStreams={new Map()}
          resolving={null}
          onPlay={vi.fn()}
          isDownload={false}
          notices={null}
          empty={null}
          resolveError={null}
          engineWarming={false}
          filters={{ cachedOnly: false, langOn: false }}
        />,
      );
    });

    const preferredBadge = host!.querySelector('[data-preferred-lang="true"]');
    expect(preferredBadge).toBeTruthy();
    expect(preferredBadge?.textContent).toContain("FR");
  });

  it("disconnects a single paired phone in ConnectRow without unpairing the rest", async () => {
    await act(async () => {
      root!.render(<ConnectRow />);
    });
    expect(host!.textContent).toContain("Pixel A");
    expect(host!.textContent).toContain("Pixel B");

    const disconnectA = host!.querySelector<HTMLButtonElement>('button[aria-label="Disconnect Pixel A"]');
    expect(disconnectA).toBeTruthy();
    await act(async () => { disconnectA?.click(); });

    expect(mocks.revokeConnectPhone).toHaveBeenCalledWith("pixel-a");
    expect(host!.textContent).not.toContain("Pixel A");
    expect(host!.textContent).toContain("Pixel B");
  });
});

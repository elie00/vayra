// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Meta } from "@/lib/cinemeta";
import { EpisodeDetailView } from "./episode-detail";

const mocks = vi.hoisted(() => ({
  openPicker: vi.fn(),
  openMeta: vi.fn(),
  goBack: vi.fn(),
  fetchEpisodeData: vi.fn(),
  saveImageToDisk: vi.fn(async (_url: string, _name: string) => ({
    saved: true,
    path: "/tmp/still.jpg",
  })),
  updateSettings: vi.fn(),
  translate: (key: string, vars?: Record<string, string | number>) =>
    vars
      ? Object.entries(vars).reduce((acc, [k, v]) => acc.replace(`{${k}}`, String(v)), key)
      : key,
}));

vi.mock("@/lib/i18n", () => ({
  t: mocks.translate,
  useT: () => mocks.translate,
}));

vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: {
      tmdbKey: "",
      omdbKey: "",
      instantPlay: false,
      showTraktComments: false,
      theme: {},
    },
    update: mocks.updateSettings,
  }),
}));

vi.mock("@/lib/download/save-binary", () => ({
  saveImageToDisk: (...args: [string, string]) => mocks.saveImageToDisk(...args),
}));

vi.mock("@/lib/platform-capabilities", () => ({
  currentPlatformCapabilities: () => ({
    browserPlayback: true,
    localFiles: true,
    mpvPlayback: true,
    nativeDownloads: true,
    nativeTorrent: true,
    social: true,
    systemCast: true,
    systemIntegration: true,
  }),
}));

vi.mock("@/lib/view", () => ({
  useView: () => ({
    openPicker: mocks.openPicker,
    openMeta: mocks.openMeta,
    goBack: mocks.goBack,
  }),
  useScrollMemory: () => {},
}));

vi.mock("@/lib/episode-data-fetcher", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/episode-data-fetcher")>();
  return {
    ...actual,
    fetchEpisodeData: (...args: unknown[]) => mocks.fetchEpisodeData(...args),
  };
});

vi.mock("@/lib/cinemeta", () => ({
  meta: vi.fn(async () => null),
}));

vi.mock("@/lib/providers/omdb", () => ({
  useOmdbScores: () => null,
  omdbScores: vi.fn(async () => null),
}));

vi.mock("@/lib/providers/harbor-imdb", () => ({
  harborImdbEpisodes: vi.fn(async () => new Map()),
}));

vi.mock("@/lib/providers/tmdb", () => ({
  useTmdbImdbId: () => null,
}));

vi.mock("@/lib/spoilers", () => ({
  episodePageBlurred: () => false,
}));

vi.mock("@/lib/resume", () => ({
  readResumeEntry: () => null,
}));

vi.mock("@/lib/window", () => ({
  openUrl: vi.fn(),
}));

vi.mock("@/views/detail/hero-ratings", () => ({
  HeroRatings: () => null,
}));

vi.mock("@/views/detail/play-mode-hint", () => ({
  PlayModeHint: ({ children }: { children: unknown }) => children,
}));

vi.mock("@/views/detail/trakt-comments", () => ({
  TraktComments: () => null,
}));

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  mocks.openPicker.mockReset();
  mocks.openMeta.mockReset();
  mocks.goBack.mockReset();
  mocks.fetchEpisodeData.mockReset();
  mocks.saveImageToDisk.mockClear();
  mocks.updateSettings.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
});

afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount());
    root = null;
  }
  host.remove();
  vi.unstubAllGlobals();
});

describe("EpisodeDetailView", () => {
  it("renders immediately from anime seed even when remote fetch returns null and preserves playback routing IDs", async () => {
    mocks.fetchEpisodeData.mockResolvedValue(null);
    const seriesMeta: Meta = {
      id: "kitsu:48899",
      type: "series",
      name: "The Apothecary Diaries Season 3",
      background: "https://media.kitsu.app/bg.jpg",
    };

    await act(async () => {
      root = createRoot(host);
      root.render(
        <EpisodeDetailView
          seriesId="kitsu:48899"
          season={3}
          episode={2}
          seriesMeta={seriesMeta}
          seed={{
            name: "The Fire-Rat Cloak",
            overview: "An interesting cloak points Maomao's imagination towards international politics.",
            stillPath: "https://media.kitsu.app/ep2.jpg",
            airDate: "2026-10-09",
            runtime: 24,
            voteAverage: 7.4,
            imdbId: "tt26743760",
            imdbSeason: 3,
            imdbEpisode: 2,
            kitsuStreamId: "kitsu:48899:2",
            isAnime: true,
          }}
        />,
      );
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const text = host.textContent ?? "";
    expect(text).not.toContain("Episode Not Found");
    expect(text).toContain("S3E2 — The Fire-Rat Cloak");
    expect(text).toContain("An interesting cloak points Maomao's imagination towards international politics.");
    expect(text).toContain("24 min");

    const playBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Play Episode"),
    );
    expect(playBtn).toBeDefined();
    act(() => {
      playBtn?.click();
    });

    expect(mocks.openPicker).toHaveBeenCalledWith(
      seriesMeta,
      expect.objectContaining({
        season: 3,
        episode: 2,
        name: "The Fire-Rat Cloak",
        kitsuStreamId: "kitsu:48899:2",
        imdbId: "tt26743760",
        imdbSeason: 3,
        imdbEpisode: 2,
      }),
      { autoPlay: false, resume: true },
    );
  });

  it("triggers episode download via the hero download icon button", async () => {
    mocks.fetchEpisodeData.mockResolvedValue(null);
    const seriesMeta: Meta = {
      id: "kitsu:48899",
      type: "series",
      name: "The Apothecary Diaries Season 3",
      background: "https://media.kitsu.app/bg.jpg",
    };

    await act(async () => {
      root = createRoot(host);
      root.render(
        <EpisodeDetailView
          seriesId="kitsu:48899"
          season={3}
          episode={2}
          seriesMeta={seriesMeta}
          seed={{
            name: "The Fire-Rat Cloak",
            overview: "Synopsis",
            stillPath: "https://media.kitsu.app/ep2.jpg",
            imdbId: "tt26743760",
            imdbSeason: 3,
            imdbEpisode: 2,
            kitsuStreamId: "kitsu:48899:2",
            isAnime: true,
          }}
        />,
      );
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const downloadBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Download"]');
    expect(downloadBtn).not.toBeNull();
    act(() => {
      downloadBtn?.click();
    });

    expect(mocks.openPicker).toHaveBeenCalledWith(
      seriesMeta,
      expect.objectContaining({
        season: 3,
        episode: 2,
        kitsuStreamId: "kitsu:48899:2",
        imdbId: "tt26743760",
      }),
      { intent: "download" },
    );
  });

  it("lets users open episode stills in MediaLightbox and download them", async () => {
    const seriesMeta: Meta = {
      id: "tmdb:tv:123",
      type: "series",
      name: "The Apothecary Diaries",
      background: "/series-bg.jpg",
    };
    mocks.fetchEpisodeData.mockResolvedValue({
      id: 99,
      episodeNumber: 8,
      seasonNumber: 1,
      name: "La Paille",
      overview: "Synopsis",
      stillPath: "/ep8-main.jpg",
      airDate: "2023-11-26",
      runtime: 23,
      voteAverage: 7.3,
      voteCount: 40,
      imdbId: null,
      guestStars: [],
      crew: [],
      stills: [
        { aspectRatio: 16 / 9, filePath: "/ep8-main.jpg", height: 1080, width: 1920, voteAverage: 8 },
        { aspectRatio: 16 / 9, filePath: "/ep8-alt.jpg", height: 1080, width: 1920, voteAverage: 7 },
      ],
    });

    await act(async () => {
      root = createRoot(host);
      root.render(
        <EpisodeDetailView
          seriesId="tmdb:tv:123"
          season={1}
          episode={8}
          seriesMeta={seriesMeta}
        />,
      );
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const viewStillsBtn = host.querySelector<HTMLButtonElement>('button[aria-label="View stills"]');
    expect(viewStillsBtn).not.toBeNull();

    const firstStillBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label="La Paille — Still 1"]',
    );
    expect(firstStillBtn).not.toBeNull();
    act(() => {
      firstStillBtn?.click();
    });

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    const img = dialog?.querySelector<HTMLImageElement>("img");
    expect(img?.getAttribute("src")).toBe("https://image.tmdb.org/t/p/original/ep8-main.jpg");

    const lightboxDlBtn = dialog?.querySelector<HTMLButtonElement>('button[aria-label="Download"]');
    expect(lightboxDlBtn).not.toBeNull();
    await act(async () => {
      lightboxDlBtn?.click();
      await Promise.resolve();
    });

    expect(mocks.saveImageToDisk).toHaveBeenCalledWith(
      "https://image.tmdb.org/t/p/original/ep8-main.jpg",
      "the-apothecary-diaries-s1e8-still-1",
    );
    expect(document.body.textContent).toContain("Saved to disk");
  });
});

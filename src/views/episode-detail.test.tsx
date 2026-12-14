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
}));

const translate = (key: string, vars?: Record<string, string | number>) =>
  vars
    ? Object.entries(vars).reduce((acc, [k, v]) => acc.replace(`{${k}}`, String(v)), key)
    : key;

vi.mock("@/lib/i18n", () => ({
  useT: () => translate,
}));

vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: {
      tmdbKey: "",
      omdbKey: "",
      instantPlay: false,
      showTraktComments: false,
    },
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
      isAnime: true,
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
      { autoPlay: false },
    );
  });
});

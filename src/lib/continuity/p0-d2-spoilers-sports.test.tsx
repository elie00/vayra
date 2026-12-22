// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Meta } from "@/lib/cinemeta";
import { setManualWatched } from "@/lib/manual-watched";
import type { SportsGame } from "@/lib/sports/espn";
import { MobileEpisodeItem } from "@/mobile/episode-item";
import { MobileCinemetaEpisodes } from "@/mobile/cinemeta-episodes";
import { MobileSports } from "@/mobile/sports";
import { CinemetaEpisodes } from "@/views/detail/cinemeta-episodes";
import { CrossSeasonResults } from "@/views/detail/series-episodes/cross-season-results";
import { AiResultList } from "@/components/search/ai-search/ai-result-list";
import { SportsCard } from "@/views/live/live-home/sports/sports-card";
import { SportsMarquee } from "@/views/live/live-home/sports/sports-marquee";

const mocks = vi.hoisted(() => ({
  settings: {
    hideSpoilers: true,
    spoilerHideThumbnails: true,
    spoilerHideTitles: true,
    spoilerHideDescriptions: true,
    spoilerSkipNext: true,
    blurEpisodes: true,
    hideSportsScores: true,
    instantPlay: false,
    seasonSourceLock: false,
  },
  updateSettings: vi.fn(),
  playLocalAware: vi.fn(),
  openMeta: vi.fn(),
  translate: (key: string, vars?: Record<string, string | number>) =>
    vars
      ? Object.entries(vars).reduce((acc, [k, v]) => acc.replace(`{${k}}`, String(v)), key)
      : key,
}));

vi.mock("@/lib/i18n", () => ({
  useT: () => mocks.translate,
  useUiLanguage: () => "en",
  getUiLanguage: () => "en",
}));
vi.mock("@/lib/settings", () => ({
  useSettings: () => ({ settings: mocks.settings, update: mocks.updateSettings }),
}));
vi.mock("@/lib/local-library/use-series-play", () => ({
  useLocalAwareSeriesPlay: () => mocks.playLocalAware,
}));
vi.mock("@/lib/view", () => ({
  useView: () => ({ openMeta: mocks.openMeta, openPicker: vi.fn(), goBack: vi.fn() }),
}));
vi.mock("@/views/detail/episode-download-button", () => ({
  EpisodeDownloadButton: () => null,
}));
vi.mock("@/components/poster", () => ({
  Poster: ({ src }: { src?: string }) => <img data-testid="poster" src={src ?? "placeholder"} alt="" />,
}));
vi.mock("@/components/search/result-poster", () => ({
  ResultPoster: () => <div data-testid="result-poster" />,
}));
vi.mock("@/lib/use-localized-overview", () => ({
  useLocalizedOverview: () => "Series overview",
}));
vi.mock("@/mobile/haptics", () => ({ haptic: vi.fn() }));
vi.mock("@/lib/sports/espn", async (orig) => {
  const actual = await orig<typeof import("@/lib/sports/espn")>();
  return {
    ...actual,
    fetchMatchSummary: vi.fn(async () => null),
  };
});

let host: HTMLDivElement;
let root: Root;

const SERIES_META: Meta = {
  id: "tt0141842",
  type: "series",
  name: "The Sopranos",
};

const VIDEOS: NonNullable<Meta["videos"]> = [
  {
    id: "tt0141842:1:1",
    season: 1,
    episode: 1,
    name: "Pilot",
    overview: "Tony sees a psychiatrist.",
    thumbnail: "https://img.example/s1e1.jpg",
  },
  {
    id: "tt0141842:1:2",
    season: 1,
    episode: 2,
    name: "46 Long",
    overview: "Brendan hijacks a truck.",
    thumbnail: "https://img.example/s1e2.jpg",
  },
  {
    id: "tt0141842:1:3",
    season: 1,
    episode: 3,
    name: "Major Betrayal Twist",
    overview: "Secret ending spoiler revealed.",
    thumbnail: "https://img.example/s1e3.jpg",
  },
];

const FINAL_GAME: SportsGame = {
  id: "game-1",
  league: "NBA",
  state: "post",
  detail: "Final",
  startMs: Date.now() - 7200_000,
  away: { name: "Celtics", abbr: "BOS", logo: "", score: "112", winner: true },
  home: { name: "Lakers", abbr: "LAL", logo: "", score: "104", winner: false },
};

const WIN_ONLY_GAME: SportsGame = {
  id: "game-2",
  league: "UFC",
  state: "post",
  detail: "Final",
  startMs: Date.now() - 3600_000,
  away: { name: "Fighter A", abbr: "FA", logo: "", score: "", winner: true },
  home: { name: "Fighter B", abbr: "FB", logo: "", score: "", winner: false },
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.settings.hideSpoilers = true;
  mocks.settings.spoilerHideThumbnails = true;
  mocks.settings.spoilerHideTitles = true;
  mocks.settings.spoilerHideDescriptions = true;
  mocks.settings.spoilerSkipNext = true;
  mocks.settings.hideSportsScores = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("P0-D2 anti-spoiler closure across Android, Cinemeta, and search", () => {
  it("masks unwatched episode thumbnail, title, aria-label, and synopsis in MobileEpisodeItem with tap-to-reveal", () => {
    act(() =>
      root.render(
        <ul>
          <MobileEpisodeItem
            number={5}
            title="The Killer Revealed"
            facts={["52 min"]}
            synopsis="The butler did it in the final scene."
            still="https://img.example/killer.jpg"
            seed="ep-5"
            spoiler={{ thumb: true, title: true, desc: true }}
            onPlay={vi.fn()}
          />
        </ul>,
      ),
    );
    expect(host.textContent).not.toContain("The Killer Revealed");
    expect(host.textContent).not.toContain("The butler did it");
    expect(host.querySelector("button")?.getAttribute("aria-label")).toBe("Play Episode 5");
    expect(host.querySelector('[data-testid="poster"]')?.getAttribute("src")).toBe("placeholder");

    // Tap explicit reveal button for synopsis
    const revealBtn = host.querySelector<HTMLButtonElement>('[data-spoiler-masked="desc"]');
    expect(revealBtn).not.toBeNull();
    act(() => revealBtn!.click());
    expect(host.textContent).toContain("The butler did it in the final scene.");
    expect(host.textContent).toContain("The Killer Revealed");
  });

  it("masks unwatched future episodes in MobileCinemetaEpisodes and desktop CinemetaEpisodes while honoring spoilerSkipNext", () => {
    setManualWatched("tt0141842", 1, 1, true); // E1 watched -> E2 is next up (clear) -> E3 is masked!

    act(() => root.render(<MobileCinemetaEpisodes meta={SERIES_META} videos={VIDEOS} />));
    expect(host.textContent).toContain("Pilot");
    expect(host.textContent).toContain("46 Long");
    expect(host.textContent).not.toContain("Major Betrayal Twist");
    expect(host.textContent).not.toContain("Secret ending spoiler revealed.");

    act(() => root.render(<CinemetaEpisodes meta={SERIES_META} videos={VIDEOS} />));
    expect(host.textContent).toContain("Pilot");
    expect(host.textContent).toContain("46 Long");
    expect(host.textContent).not.toContain("Major Betrayal Twist");
  });

  it("masks unwatched episodes in CrossSeasonResults and AiResultList", () => {
    setManualWatched("tt0141842", 1, 1, true);
    act(() =>
      root.render(
        <CrossSeasonResults
          meta={SERIES_META}
          videos={VIDEOS}
          query="s1e"
          imdbId="tt0141842"
          watchedKeys={new Set(["1:1"])}
        />,
      ),
    );
    expect(host.textContent).toContain("Pilot");
    expect(host.textContent).not.toContain("Major Betrayal Twist");

    act(() =>
      root.render(
        <AiResultList
          results={[
            { meta: SERIES_META, season: 1, episode: 1, episodeTitle: "Pilot" },
            { meta: SERIES_META, season: 1, episode: 3, episodeTitle: "Major Betrayal Twist" },
          ]}
          onClose={vi.fn()}
        />,
      ),
    );
    expect(host.textContent).toContain("Pilot");
    expect(host.textContent).not.toContain("Major Betrayal Twist");
  });
});

describe("P0-D2 anti-spoiler Sports score hiding (Desktop + Android)", () => {
  it("hides scores and WIN badges on desktop SportsCard and reveals a single card on click", () => {
    act(() =>
      root.render(
        <>
          <SportsCard game={FINAL_GAME} onSelect={vi.fn()} />
          <SportsCard game={WIN_ONLY_GAME} onSelect={vi.fn()} />
        </>,
      ),
    );
    expect(host.textContent).not.toContain("112");
    expect(host.textContent).not.toContain("104");
    expect(host.textContent).not.toContain("WIN");
    expect(host.querySelectorAll('[data-score-masked="true"]').length).toBeGreaterThanOrEqual(4);

    // Reveal first card only
    const revealBtns = host.querySelectorAll<HTMLButtonElement>('button[aria-label="Reveal score"]');
    expect(revealBtns.length).toBe(2);
    act(() => revealBtns[0].click());
    expect(host.textContent).toContain("112");
    expect(host.textContent).toContain("104");
    expect(host.textContent).not.toContain("WIN");
  });

  it("toggles hideSportsScores from SportsMarquee and masks/reveals scores in Android MobileSports", () => {
    const onToggle = vi.fn();
    act(() =>
      root.render(
        <SportsMarquee
          games={[FINAL_GAME]}
          leagues={[]}
          selected="all"
          selectedLeagues={[]}
          onLeague={vi.fn()}
          onLeaguesChange={vi.fn()}
          onSelect={vi.fn()}
        />,
      ),
    );
    const toggleBtn = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Show scores"));
    expect(toggleBtn).toBeDefined();
    act(() => toggleBtn!.click());
    expect(mocks.updateSettings).toHaveBeenCalledWith({ hideSportsScores: false });

    act(() =>
      root.render(
        <MobileSports
          games={[FINAL_GAME, WIN_ONLY_GAME]}
          selected="all"
          onLeague={vi.fn()}
          selectedLeagues={[]}
          onLeaguesChange={vi.fn()}
          onSelect={vi.fn()}
          hideScores
          onToggleHideScores={onToggle}
        />,
      ),
    );
    expect(host.textContent).not.toContain("112");
    expect(host.textContent).not.toContain("104");
    expect(host.textContent).not.toContain("WIN");

    const mobileToggle = host.querySelector<HTMLButtonElement>('button[aria-label="Show scores"]');
    expect(mobileToggle).not.toBeNull();
    act(() => mobileToggle!.click());
    expect(onToggle).toHaveBeenCalledTimes(1);

    const mobileReveal = host.querySelectorAll<HTMLButtonElement>('button[aria-label="Reveal score"]');
    act(() => mobileReveal[0].click());
    expect(host.textContent).toContain("112");
    expect(host.textContent).toContain("104");
  });
});

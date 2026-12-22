// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Meta } from "@/lib/cinemeta";
import { FeaturedBanner } from "../featured-banner";

const mocks = vi.hoisted(() => ({
  openMeta: vi.fn(),
}));

vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("@/lib/settings", () => ({
  useSettings: () => ({ settings: { tmdbKey: "tmdb-key" }, update: vi.fn() }),
}));
vi.mock("@/lib/view", () => ({
  useView: () => ({ openMeta: mocks.openMeta }),
}));
vi.mock("@/lib/logo", () => ({
  peekCachedLogo: () => undefined,
  resolveLogo: () => Promise.resolve(undefined),
}));
vi.mock("@/lib/providers/tmdb", () => ({
  useTmdbImdbId: () => null,
  tmdbMovieImages: () => Promise.resolve([]),
}));
vi.mock("@/lib/use-localized-overview", () => ({
  useLocalizedOverview: (meta: Meta) => meta.description ?? "",
}));
vi.mock("@/lib/live-imdb", () => ({
  useLiveImdbRating: () => ({ value: "8.0", isImdb: true }),
}));
vi.mock("@/lib/onboarding", () => ({
  useOnboarding: () => ({ isDismissed: () => true, dismiss: vi.fn() }),
}));
vi.mock("@/lib/visibility", () => ({
  observe: () => () => {},
  usePageVisible: () => true,
}));
vi.mock("@/lib/awards-history", () => ({
  useMergedAwards: () => [],
}));
vi.mock("@/lib/providers/wikidata", () => ({
  awardSummary: () => [],
  useAwards: () => null,
}));
vi.mock("@/lib/discover/store", () => ({
  trackEvent: vi.fn(),
}));
vi.mock("@/lib/feed/preferences", () => ({
  getVote: () => null,
  setVote: vi.fn(),
  subscribePrefs: () => () => {},
}));

const ITEMS: Meta[] = [
  {
    id: "tmdb:530915",
    type: "movie",
    name: "1917",
    poster: "https://image.tmdb.org/t/p/w500/poster-1917.jpg",
    background: "https://image.tmdb.org/t/p/w780/bg-1917.jpg",
    releaseInfo: "2020",
    genres: ["War", "Drama"],
    description: "Two British soldiers receive orders to deliver a warning.",
  },
  {
    id: "tmdb:872585",
    type: "movie",
    name: "Oppenheimer",
    poster: "https://image.tmdb.org/t/p/w500/poster-opp.jpg",
    background: "https://image.tmdb.org/t/p/w780/bg-opp.jpg",
    releaseInfo: "2023",
    genres: ["Drama", "History"],
    description: "The story of J. Robert Oppenheimer.",
    providerBadge: {
      name: "Netflix",
      logo: "https://image.tmdb.org/t/p/original/netflix.png",
      tint: "#E50914",
    },
  },
];

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("FeaturedBanner", () => {
  it("renders a full-bleed poster without any 'Featured' pill overlay or 2px inset gaps", async () => {
    await act(async () => root.render(<FeaturedBanner items={ITEMS} />));

    expect(host.textContent).not.toContain("Featured\n");
    const heroCard = host.querySelector('[role="button"]');
    expect(heroCard).not.toBeNull();
    expect(heroCard?.className).not.toContain("vayra-stage");
    expect(heroCard?.className).toContain("overflow-hidden");
    expect(heroCard?.textContent).not.toContain("Featured");

    expect(heroCard?.innerHTML).not.toContain("inset-[2px]");
    expect(heroCard?.innerHTML).not.toContain("rounded-[14px]");

    const imgs = [...(heroCard?.querySelectorAll("img") ?? [])];
    const backdropImg = imgs.find((img) =>
      img.getAttribute("src")?.includes("/t/p/w1280/bg-1917.jpg"),
    );
    expect(backdropImg).toBeDefined();
    expect(backdropImg?.className).toContain("inset-0");
    expect(backdropImg?.className).toContain("object-cover");
  });

  it("shows providerBadge when present and steps slides from the single header stepper without duplicating the counter in SidePanel", async () => {
    await act(async () => root.render(<FeaturedBanner items={ITEMS} />));

    const aside = host.querySelector("aside");
    expect(aside).not.toBeNull();
    expect(aside?.textContent).not.toContain("01/02");
    expect(host.textContent).toContain("01 / 02");

    const nextBtn = host.querySelector('section > div:first-child button[aria-label="Next"]');
    expect(nextBtn).not.toBeNull();
    await act(async () => nextBtn!.dispatchEvent(new MouseEvent("click", { bubbles: true })));

    expect(host.textContent).toContain("02 / 02");
    expect(host.textContent).toContain("Popular on");
    expect(host.querySelector('img[alt="Netflix"]')).not.toBeNull();
  });
});

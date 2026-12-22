// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnimeIcon } from "@/components/icons/anime-icon";
import { MoviesIcon } from "@/components/icons/movies-icon";
import { TvIcon } from "@/components/icons/tv-icon";
import { Discover } from "./discover";

const mocks = vi.hoisted(() => ({
  setView: vi.fn(),
  openCollections: vi.fn(),
  settings: {
    tmdbKey: "tmdb-key",
    tmdbLanguage: "fr-FR",
    region: "FR",
    feedLocaleBias: false,
    preferredLanguages: [],
    streaming: {},
    hideContent: { anime: false, liveTv: false, sports: false },
    aiSearchKey: "",
  },
  viewCtx: null as { setView: ReturnType<typeof vi.fn>; openCollections: ReturnType<typeof vi.fn> } | null,
}));

vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("@/lib/view", () => ({
  useScrollMemory: vi.fn(),
  useView: () => (mocks.viewCtx ??= {
    setView: mocks.setView,
    openCollections: mocks.openCollections,
  }),
}));
vi.mock("@/lib/parental", () => ({
  useParental: () => ({ locked: false, hiddenTabs: {} }),
}));
vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: mocks.settings,
    update: vi.fn(),
  }),
}));
vi.mock("@/lib/platform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/platform")>();
  return {
    ...actual,
    hasNativeDesktopUx: () => true,
    isMobileTauri: () => false,
  };
});
vi.mock("@/lib/feed", () => ({
  fetchCriticsPickList: () => Promise.resolve([]),
  fetchFeatured: () => Promise.resolve([]),
  getPool: () => Promise.resolve([]),
  selectDailyRows: () => [],
}));
vi.mock("@/lib/discover/store", () => ({
  getStore: () => ({ affinity: {} }),
  subscribe: () => () => {},
}));
vi.mock("@/lib/feed/preferences", () => ({
  getDownvotedIds: () => [],
  getUpvotedIds: () => [],
  subscribePrefs: () => () => {},
}));
vi.mock("@/lib/playback-history", () => ({
  recentlyPlayed: () => ({ ids: new Set<string>(), titles: new Set<string>() }),
  subscribePlayback: () => () => {},
  watchTitleKey: (name: string) => name.toLowerCase(),
}));
vi.mock("@/lib/page-rows", () => ({
  applyPageRows: <T,>(items: T[]) => items,
  hasPageRowChanges: () => false,
  movePageRow: vi.fn(),
  orderedRowKeys: () => [],
  renamePageRow: vi.fn(),
  resetPageRows: vi.fn(),
  togglePageRowHidden: vi.fn(),
  usePageRows: () => ({
    editMode: false,
    setEditMode: vi.fn(),
    custom: { order: [], hidden: [], renamed: {} },
    persist: vi.fn(),
  }),
}));
vi.mock("@/components/featured-banner", () => ({
  FeaturedBanner: () => <div data-testid="featured-banner" />,
}));
vi.mock("@/components/search/ask-harbor", () => ({
  AskHarbor: () => null,
}));
vi.mock("@/components/back-to-top", () => ({
  BackToTop: () => null,
}));
vi.mock("@/components/genre-tiles", () => ({ GenreTiles: () => null }));
vi.mock("@/components/language-tiles", () => ({ LanguageTiles: () => null }));
vi.mock("@/components/award-tiles", () => ({ AwardTiles: () => null }));
vi.mock("@/components/collections-row", () => ({ CollectionsRow: () => null }));
vi.mock("@/components/critics-pick", () => ({ CriticsPick: () => null }));
vi.mock("@/components/discovery-queue-cta", () => ({ DiscoveryQueueCta: () => null }));
vi.mock("./discover/discover-rail", () => ({ Rail: () => null }));
vi.mock("./discover/use-deduped-rows", () => ({ useDedupedRows: () => ({}) }));

let host: HTMLDivElement;
let root: Root;

function iconPathSignature(node: React.ReactElement): string[] {
  const scratch = document.createElement("div");
  const r = createRoot(scratch);
  act(() => r.render(node));
  const shapes = [...scratch.querySelectorAll("path, rect")].map(
    (el) => `${el.tagName}:${el.getAttribute("d") ?? `${el.getAttribute("x")},${el.getAttribute("y")}`}`,
  );
  act(() => r.unmount());
  scratch.remove();
  return shapes;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("Discover header & category icons", () => {
  it("uses the exact same Movies, Shows, and Anime Promethee icons as the sidebar sub-tabs and navigates cleanly", async () => {
    await act(async () => root.render(<Discover active />));

    const nav = host.querySelector("[data-explore-categories]");
    expect(nav).not.toBeNull();
    const buttons = [...(nav?.querySelectorAll("button") ?? [])];
    expect(buttons.map((b) => b.textContent?.trim())).toEqual([
      "nav.movies",
      "nav.shows",
      "nav.anime",
      "Collections",
    ]);

    const shapesForBtn = (btn: HTMLButtonElement) =>
      [...(btn.querySelector("svg")?.querySelectorAll("path, rect") ?? [])].map(
        (el) => `${el.tagName}:${el.getAttribute("d") ?? `${el.getAttribute("x")},${el.getAttribute("y")}`}`,
      );

    expect(shapesForBtn(buttons[0])).toEqual(iconPathSignature(<MoviesIcon />));
    expect(shapesForBtn(buttons[1])).toEqual(iconPathSignature(<TvIcon />));
    expect(shapesForBtn(buttons[2])).toEqual(iconPathSignature(<AnimeIcon />));

    for (const btn of buttons) {
      await act(async () => btn.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    }

    expect(mocks.setView).toHaveBeenNthCalledWith(1, "movies");
    expect(mocks.setView).toHaveBeenNthCalledWith(2, "shows");
    expect(mocks.setView).toHaveBeenNthCalledWith(3, "anime");
    expect(mocks.openCollections).toHaveBeenCalledTimes(1);
  });
});

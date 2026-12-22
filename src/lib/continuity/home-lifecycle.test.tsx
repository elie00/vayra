// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { importConnectHistory } from "@/lib/connect/history";
import { disposeLumaStore, type LumaResumeEntry } from "@/lib/luma";
import { readResumeEntry } from "@/lib/resume";
import { setSeriesLifecycle } from "./series-lifecycle";
import { MobileHome } from "@/mobile/home";
import { MacPersonalSections } from "@/views/home/mac-personal-sections";

vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("@/lib/view", () => ({ useView: () => ({}) }));
vi.mock("@/lib/settings", () => ({ useSettings: () => ({ settings: {} }) }));
vi.mock("@/lib/trakt/provider", () => ({
  useTrakt: () => ({ isConnected: false }),
}));
vi.mock("@/lib/trakt/watchlist", () => ({ fetchWatchlist: vi.fn() }));
vi.mock("@/lib/watchlist", () => ({
  readLocalEntries: () => [],
  subscribeWatchlist: () => () => {},
}));
vi.mock("@/lib/watchlist-merge", () => ({
  filterLibrary: () => [],
  mergeWatchlist: () => [],
}));
vi.mock("@/lib/download/downloads-store", () => ({ useDownloads: () => [] }));
vi.mock("@/lib/new-episodes", () => ({ useHasNewEpisodeForMeta: () => 0 }));
vi.mock("@/views/library/use-watchlist-data", () => ({
  useWatchlistData: () => ({ merged: [] }),
}));
vi.mock("@/mobile/offline-mark", () => ({ useOfflineIds: () => new Set() }));
vi.mock("@/components/row", () => ({
  Row: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/session-handoff-banner", () => ({
  SessionHandoffBanner: () => null,
}));
vi.mock("@/components/nudge", () => ({ TmdbNudge: () => null }));
vi.mock("@/components/pick-card", () => ({ PickCard: () => null }));
vi.mock("@/components/continue-card", () => ({ ContinueCard: () => null }));
vi.mock("@/components/top-rank-card", () => ({ TopRankCard: () => null }));
vi.mock("@/views/home/row-skeleton", () => ({ RowSkeleton: () => null }));
vi.mock("@/views/home/luma-resume-section", () => ({
  LumaResumeCard: ({ entry }: { entry: LumaResumeEntry }) => (
    <span>{entry.presentation.title}</span>
  ),
}));

it("Mettre de côté — les deux accueils doivent cacher la carte et conserver la reprise", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  disposeLumaStore("default");
  const host = document.createElement("div");
  const root = createRoot(host);
  const title = "Les Soprano";
  const metaId = "tt0141842";
  try {
    expect(
      importConnectHistory([
        {
          metaId,
          title,
          mediaType: "series",
          season: 1,
          episode: 1,
          positionMs: 1_394_000,
          durationMs: 3_600_000,
          updatedAt: Date.now(),
        },
      ]),
    ).toBe(1);
    await act(async () =>
      root.render(
        <>
          <div id="desktop">
            <MacPersonalSections
              items={[]}
              libraryItems={[]}
              onDismiss={() => {}}
            />
          </div>
          <div id="mobile">
            <MobileHome
              nudgeSuppress={true}
              heroSlides={[]}
              signedIn={false}
              cwItems={[]}
              onDismissCw={() => {}}
              top10={[]}
              top10Title=""
              rows={[]}
              loadMore={() => {}}
            />
          </div>
        </>,
      ),
    );
    const visible = () =>
      ["desktop", "mobile"].filter((id) =>
        host.querySelector("#" + id)?.textContent?.includes(title),
      );
    expect(visible()).toEqual(["desktop", "mobile"]);
    await act(async () => setSeriesLifecycle(metaId, "paused"));
    expect(readResumeEntry(metaId, 1, 1)?.ms).toBe(1_394_000);
    expect(visible()).toEqual([]);
  } finally {
    await act(async () => root.unmount());
    setSeriesLifecycle(metaId, "active");
    vi.unstubAllGlobals();
  }
});

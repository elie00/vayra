// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/addon-events", () => ({ sendLibraryEvent: vi.fn() }));
vi.mock("@/lib/trakt/watchlist", () => ({ addToWatchlist: vi.fn(), removeFromWatchlist: vi.fn() }));
vi.mock("@/lib/trakt/ids", () => ({ stremioIdToTraktTarget: () => ({ ok: false }) }));
vi.mock("@/lib/simkl/watchlist", () => ({ addToWatchlist: vi.fn(), removeFromWatchlist: vi.fn() }));
vi.mock("@/lib/simkl/ids", () => ({ stremioIdToSimklTarget: () => ({ ok: false }) }));
vi.mock("@/lib/simkl/session", () => ({ isAuthenticated: () => false }));
vi.mock("@/lib/stremio", () => ({
  cloudWriteId: () => null,
  saveStremioBookmark: vi.fn(),
  removeStremioBookmark: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ readActiveStremioAuthKey: () => null }));

import {
  removeFromWatchlistSource,
  setWatchlistAggregate,
  setWatchlistSource,
  watchlistHas,
} from "./watchlist";

beforeEach(() => {
  localStorage.clear();
  setWatchlistAggregate([]);
});

describe("watchlist per-source slices", () => {
  it("preserves Simkl entries when Stremio or Trakt updates independently", () => {
    setWatchlistSource("simkl", ["tt9990001"]);
    setWatchlistSource("stremio", ["tt1110001"]);
    setWatchlistSource("trakt", ["tt2220001"]);

    expect(watchlistHas("tt9990001")).toBe(true);
    expect(watchlistHas("tt1110001")).toBe(true);
    expect(watchlistHas("tt2220001")).toBe(true);

    removeFromWatchlistSource("stremio", "tt1110001");
    expect(watchlistHas("tt1110001")).toBe(false);
    expect(watchlistHas("tt9990001")).toBe(true);
    expect(watchlistHas("tt2220001")).toBe(true);
  });
});

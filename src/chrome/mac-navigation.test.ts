import { describe, expect, it } from "vitest";
import {
  MAC_EXPLORE_CORE_VIEWS,
  MAC_EXPLORE_EXTRA_VIEWS,
  MAC_EXPLORE_VIEWS,
  MAC_PRIMARY_VIEWS,
  MAC_SECONDARY_VIEWS,
  isExploreView,
  isLibraryView,
  sanitizeMacPins,
} from "./mac-navigation";
import { NAV_ITEMS } from "./nav-items";

describe("Mac navigation contract", () => {
  it("provides top-rail primary destinations while calendar, salons, and settings sit below Explorer and library/downloads/stats live on ProfileChip", () => {
    expect(MAC_PRIMARY_VIEWS).toEqual(["home", "discover"]);
    expect(MAC_SECONDARY_VIEWS).toEqual(["calendar", "salons", "settings"]);
    expect(isLibraryView("library")).toBe(true);
    expect(isLibraryView("downloads")).toBe(true);
    expect(isLibraryView("stats")).toBe(true);
    expect(isLibraryView("home")).toBe(false);
  });

  it("retains simplified Explore sub-destinations without catalogs, kids, live, sports, or calendar", () => {
    expect(MAC_EXPLORE_CORE_VIEWS).toEqual(["movies", "shows", "anime"]);
    expect(MAC_EXPLORE_EXTRA_VIEWS).toEqual(["vod"]);
    for (const view of MAC_EXPLORE_VIEWS) {
      expect(NAV_ITEMS.some((i) => i.view === view)).toBe(true);
      expect(isExploreView(view)).toBe(true);
    }
    expect(isExploreView("catalogs")).toBe(false);
    expect(isExploreView("kids")).toBe(false);
    expect(isExploreView("live")).toBe(false);
    expect(isExploreView("sports")).toBe(false);
    expect(isExploreView("calendar")).toBe(false);
    expect(isExploreView("settings")).toBe(false);
  });

  it("persists only unique known categories, dropping removed views like catalogs/kids/live/sports/calendar", () => {
    expect(
      sanitizeMacPins(["anime", "anime", "movies", "catalogs", "kids", "live", "sports", "calendar", "settings", "discover", null, "missing"]),
    ).toEqual(["anime", "movies"]);
    expect(sanitizeMacPins({ anime: true })).toEqual([]);
  });
});

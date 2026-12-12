import { describe, expect, it } from "vitest";
import { MAC_EXPLORE_VIEWS, MAC_PRIMARY_VIEWS, isExploreView, isLibraryView, sanitizeMacPins } from "./mac-navigation";
import { NAV_ITEMS } from "./nav-items";

describe("Mac navigation contract", () => {
  it("provides the three top-rail primary destinations while library, downloads, and stats live on ProfileChip", () => {
    expect(MAC_PRIMARY_VIEWS).toEqual(["home", "discover", "salons"]);
    expect(isLibraryView("library")).toBe(true);
    expect(isLibraryView("downloads")).toBe(true);
    expect(isLibraryView("stats")).toBe(true);
    expect(isLibraryView("home")).toBe(false);
  });
  it("retains all catalog destinations under Explore", () => {
    for (const view of MAC_EXPLORE_VIEWS) {
      expect(NAV_ITEMS.some((i) => i.view === view)).toBe(true);
      expect(isExploreView(view)).toBe(true);
    }
    expect(isExploreView("settings")).toBe(false);
  });
  it("persists only unique known categories, never arbitrary routes", () => {
    expect(sanitizeMacPins(["anime", "anime", "movies", "settings", "discover", null, "missing"])).toEqual(["anime", "movies"]);
    expect(sanitizeMacPins({ anime: true })).toEqual([]);
  });
});

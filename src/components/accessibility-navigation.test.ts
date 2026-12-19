// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const viewState = vi.hoisted(() => ({
  topKind: "home",
  meta: null as { name: string } | null,
  picker: null as { meta: { name: string } } | null,
  player: null as { meta: { name: string } } | null,
}));

vi.mock("@/lib/view", () => ({ useView: () => viewState }));
vi.mock("@/lib/i18n", () => ({
  useT: () => (key: string) => ({ "nav.home": "Accueil", "nav.settings": "Réglages" })[key] ?? key,
}));

import { AccessibilityNavigation, announcementForView } from "./accessibility-navigation";

const translate = (key: string) => ({ "nav.home": "Accueil", "nav.settings": "Réglages" })[key] ?? key;

afterEach(() => {
  viewState.topKind = "home";
  viewState.meta = null;
  viewState.picker = null;
  viewState.player = null;
  vi.unstubAllGlobals();
});

describe("accessible view announcement", () => {
  it("prefers the current media title for layered views", () => {
    expect(announcementForView("player", "  North Line  ", translate)).toBe("North Line");
  });

  it("uses localized labels for primary views", () => {
    expect(announcementForView("home", undefined, translate)).toBe("Accueil");
    expect(announcementForView("settings", undefined, translate)).toBe("Réglages");
  });

  it("keeps unknown view names understandable", () => {
    expect(announcementForView("episode-detail", undefined, translate)).toBe("episode detail");
  });
});

describe("skip-to-content link", () => {
  it("renders when browsing and hides while the video player is active", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    const root = createRoot(host);

    act(() => root.render(createElement(AccessibilityNavigation)));
    expect(host.querySelector('a[href="#vayra-current-content"]')).not.toBeNull();

    viewState.topKind = "player";
    viewState.player = { meta: { name: "Dune: Part Two" } };
    act(() => root.render(createElement(AccessibilityNavigation)));
    expect(host.querySelector('a[href="#vayra-current-content"]')).toBeNull();

    act(() => root.unmount());
  });
});

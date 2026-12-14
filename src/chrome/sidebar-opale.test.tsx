// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "./sidebar";

const mocks = vi.hoisted(() => ({
  view: "home" as "home" | "discover" | "library" | "movies" | "kids",
  collapsed: true,
  nativeDesktopUx: true,
  macDesktop: true,
}));

vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("@/lib/view", () => ({
  useView: () => ({ view: mocks.view, setView: vi.fn(), chromeHidden: false }),
}));
vi.mock("@/lib/parental", () => ({
  useParental: () => ({ locked: false, unlock: vi.fn(), hiddenTabs: {} }),
}));
vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: {
      sidebarCollapsed: mocks.collapsed,
      theme: { preset: "studio" },
      showPlaylistsTab: false,
      hideContent: {},
      macPinnedViews: [],
      hotkeys: {},
    },
    update: vi.fn(),
  }),
}));
vi.mock("@/lib/download/downloads-store", () => ({
  useActiveDownloadCount: () => 0,
}));
vi.mock("@/lib/search-context", () => ({
  useSearch: () => ({ setOpen: vi.fn() }),
}));
vi.mock("@/lib/platform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/platform")>();
  return {
    ...actual,
    desktopUx: () => (mocks.nativeDesktopUx ? (mocks.macDesktop ? "mac" : "windows") : "none"),
    hasNativeDesktopUx: () => mocks.nativeDesktopUx,
    isMacDesktop: () => mocks.macDesktop,
    isMobileTauri: () => false,
    isWeb: () => false,
  };
});
vi.mock("@/lib/nav-drawer", () => ({
  setNavDrawer: vi.fn(),
  useNavDrawer: () => false,
}));
vi.mock("@/chrome/sidebar/profile-chip", () => ({
  ProfileChip: () => <div data-testid="profile-chip" />,
}));
vi.mock("@/chrome/sidebar/use-salons-indicator", () => ({
  useSalonsIndicator: () => ({ hasDot: false, pendingCount: 0, hasActiveRoom: false }),
}));
vi.mock("@/chrome/sidebar/collapse-toggle", () => ({
  CollapseToggle: ({ collapsed }: { collapsed: boolean }) => (
    <button type="button" data-testid="collapse-toggle" aria-pressed={collapsed} />
  ),
}));
vi.mock("@/components/parental-pin-modal", () => ({
  ParentalPinModal: () => null,
}));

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
  mocks.view = "home";
  mocks.collapsed = true;
  mocks.nativeDesktopUx = true;
  mocks.macDesktop = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("Opale x Obscura sidebar structure", () => {
  it("places CollapseToggle at the top before <nav> and ProfileChip at the bottom after <nav> in both states", async () => {
    for (const collapsed of [true, false]) {
      mocks.collapsed = collapsed;
      await act(async () => root.render(<Sidebar />));
      const toggle = host.querySelector('[data-testid="collapse-toggle"]');
      const profile = host.querySelector('[data-testid="profile-chip"]');
      const nav = host.querySelector("nav");
      expect(toggle).not.toBeNull();
      expect(profile).not.toBeNull();
      expect(nav).not.toBeNull();
      expect(nav!.compareDocumentPosition(toggle!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
      expect(nav!.compareDocumentPosition(profile!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("renders HarborMark with text-accent on native desktop and exposes data-sidebar-search", async () => {
    mocks.nativeDesktopUx = true;
    await act(async () => root.render(<Sidebar />));
    const logoSvg = host.querySelector('button[aria-label="chrome.harborHome"] svg');
    expect(logoSvg?.getAttribute("class")).toContain("text-accent");
    expect(host.querySelector("[data-sidebar-search]")).not.toBeNull();

    mocks.nativeDesktopUx = false;
    await act(async () => root.render(<Sidebar />));
    const webLogoSvg = host.querySelector('button[aria-label="chrome.harborHome"] svg');
    expect(webLogoSvg?.getAttribute("class")).not.toContain("text-accent");
  });

  it("keeps Opale x Obscura tokens and rules in native-cinema.css without forbidden blanket transitions", () => {
    const css = readFileSync("src/styles/native-cinema.css", "utf8");
    const forbiddenTransitionAll = new RegExp("(?:transition-" + "all|transition\\s*:\\s*" + "all\\b)");
    expect(css).not.toMatch(forbiddenTransitionAll);

    expect(css).toContain("--cinema-light: color-mix(in srgb, var(--color-accent) 78%, #ffffff);");
    expect(css).toContain("--cinema-sidebar-tint: color-mix(in srgb, var(--color-surface) 88%, var(--color-canvas));");
    expect(css).toContain("--cinema-active-fill: color-mix(in srgb, var(--color-accent) 14%, transparent);");
    expect(css).toContain("--cinema-rule: color-mix(in srgb, var(--color-ink) 9%, transparent);");
    expect(css).toContain(':root[data-color-scheme="light"]:is([data-os="macos"], [data-os="windows"], [data-os="android"])');
    expect(css).toContain("background: var(--cinema-sidebar-tint);");
    expect(css).toContain("border-inline-end: 0;");
    expect(css).toContain("box-shadow: none;");
    expect(css).toContain("[data-vayra-topbar]::before");
    expect(css).toContain(".vayra-topbar-scrolled::before");
    expect(css).toContain("mask-image: linear-gradient");
    expect(css).toContain("[data-desktop-sidebar]:not([data-sidebar-hidden]) ~ * .vayra-hero-fade-bottom");
    expect(css).toContain("-webkit-mask-composite: source-in;");
    expect(css).toContain("mask-composite: intersect;");
    expect(css).toContain('[dir="rtl"] [data-desktop-sidebar]:not([data-sidebar-hidden]) ~ * .vayra-hero-fade-bottom');
    expect(css).not.toContain("box-shadow: inset -1px 0");
    expect(css).not.toContain("box-shadow: inset 1px 0");
    expect(css).not.toContain("box-shadow: inset 0 -1px 0");
    expect(css).toContain('[data-vayra-nav][data-active]:not([data-vayra-nav="library"])');
    expect(css).toContain("[data-sidebar-search]");
    expect(css).toContain(".vayra-topbar-scrolled");
    expect(css).toContain("prefers-reduced-transparency: reduce");
    expect(css).toContain(".vayra-chrome-pill");
    expect(css).toContain(":root[data-theme-preset=\"cool-grey\"]");
    expect(css).toContain("var(--vayra-canvas-bg, var(--color-canvas))");
    expect(css).toContain("var(--vayra-top-bg, var(--color-canvas))");
    expect(css).toContain("radial-gradient(ellipse at 85% 18%, #1e354d 0%, #111f2c 54%, #0c141b)");
    expect(css).toContain("background: #ffffff; color: #0c141b;");
    expect(css).toContain(".mobile-pages [aria-pressed=\"true\"] span { background: var(--color-accent); width: 34px; }");
  });

  it("hides the desktop sidebar completely (0px width, hidden, inert) when collapsed for full-focus mode", async () => {
    mocks.collapsed = true;
    await act(async () => root.render(<Sidebar />));
    const aside = host.querySelector("aside");
    expect(aside).not.toBeNull();
    expect(aside?.getAttribute("data-sidebar-hidden")).toBe("");
    expect(aside?.getAttribute("aria-hidden")).toBe("true");
    expect(aside?.className).toContain("w-0");
    expect(aside?.className).toContain("opacity-0");

    mocks.collapsed = false;
    await act(async () => root.render(<Sidebar />));
    expect(aside?.getAttribute("data-sidebar-hidden")).toBeNull();
    expect(aside?.getAttribute("aria-hidden")).toBe("false");
    expect(aside?.className).toContain("opacity-100");
  });

  it("renders simplified Explorer sub-tabs without duplicate Discover, Catalogs, Kids, or TV/Sports, and orders Calendar/Salons/Settings below", async () => {
    mocks.view = "discover";
    mocks.collapsed = false;
    await act(async () => root.render(<Sidebar />));

    const navButtons = [...host.querySelectorAll<HTMLButtonElement>("nav [data-vayra-nav]")].map(
      (btn) => btn.getAttribute("data-vayra-nav"),
    );

    expect(navButtons).toEqual(["home", "discover", "movies", "shows", "anime", "calendar", "salons", "settings"]);
    expect(navButtons.filter((v) => v === "discover")).toHaveLength(1);
    expect(navButtons).not.toContain("catalogs");
    expect(navButtons).not.toContain("live");
    expect(navButtons).not.toContain("sports");
    expect(navButtons).not.toContain("kids");

    const toggle = host.querySelector<HTMLButtonElement>("[data-explore-more-toggle]");
    expect(toggle).toBeNull();
  });
});

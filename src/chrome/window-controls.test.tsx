// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  if (typeof window !== "undefined") {
    (window as Window & { __TAURI_INTERNALS__?: Record<string, unknown> }).__TAURI_INTERNALS__ = {};
  }
  return {
    isMacDesktop: true,
    topKind: "detail" as string,
    useNativeTitleBar: false,
    fullscreen: false,
    sidebarCollapsed: false,
    update: vi.fn(),
  };
});

vi.mock("@/lib/platform", () => ({
  desktopUx: () => (mocks.isMacDesktop ? "mac" : "windows"),
  hasDesktopFeatures: () => true,
  hasNativeDesktopUx: () => true,
  isMacDesktop: () => mocks.isMacDesktop,
  isMobileTauri: () => false,
}));

vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: {
      theme: { preset: "midnight", layout: "sidebar" },
      sidebarCollapsed: mocks.sidebarCollapsed,
      hotkeys: {},
      useNativeTitleBar: mocks.useNativeTitleBar,
    },
    update: mocks.update,
  }),
}));

vi.mock("@/lib/i18n", () => ({
  useT: () => (key: string) => key,
}));

vi.mock("@/lib/view", () => ({
  useView: () => ({
    chromeHidden: false,
    canGoBack: true,
    goBack: vi.fn(),
    view: "home",
    setView: vi.fn(),
    topKind: mocks.topKind,
    meta: null,
  }),
}));

vi.mock("@/lib/use-window-fullscreen", () => ({
  useWindowFullscreen: () => mocks.fullscreen,
}));

vi.mock("@/lib/theme-preview", () => ({
  useThemePreview: () => null,
}));

vi.mock("@/lib/search-context", () => ({
  useSearch: () => ({ setOpen: vi.fn() }),
}));

vi.mock("@/lib/nav-drawer", () => ({
  toggleNavDrawer: vi.fn(),
}));

vi.mock("@/lib/window", () => ({
  close: vi.fn(),
  minimize: vi.fn(),
  toggleMaximize: vi.fn(),
  startResize: vi.fn(),
  useMaximized: () => false,
  windowControlShortcut: (action: "close" | "minimize" | "zoom") =>
    action === "close" ? "Meta+W" : action === "minimize" ? "Meta+M" : "Control+Meta+F",
  windowZoomLabel: () => "chrome.maximize",
}));

vi.mock("@/components/downloads-popover", () => ({
  DownloadsButton: () => (
    <button type="button" aria-label="Downloads">
      Downloads
    </button>
  ),
}));

vi.mock("@/chrome/recording-pill", () => ({
  RecordingPill: () => null,
}));

vi.mock("@/chrome/back-chrome", () => ({
  BackChrome: () => (
    <button type="button" aria-label="common.back">
      Back
    </button>
  ),
}));

vi.mock("@/lib/together/provider", () => ({
  useTogether: () => ({
    snapshot: { state: "idle", participants: [], room: null },
    modalOpen: false,
    openModal: vi.fn(),
    closeModal: vi.fn(),
    clientId: "self",
  }),
}));

vi.mock("@/lib/together/use-self-identity", () => ({
  useSelfIdentity: () => ({ avatar: null, color: null }),
}));

vi.mock("@/lib/parental", () => ({
  useParental: () => ({ locked: false, unlock: vi.fn(), hiddenTabs: new Set() }),
}));

import { Topbar } from "./topbar";
import { ChromeWindowStrip } from "./use-chrome-nav";
import { WindowControls } from "./window-controls";
import { WindowResizeEdges } from "./window-resize-edges";
import { WindowControlButtons } from "@/components/player/transport/window-control-buttons";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.isMacDesktop = true;
  mocks.topKind = "detail";
  mocks.useNativeTitleBar = false;
  mocks.fullscreen = false;
  mocks.sidebarCollapsed = false;
  mocks.update.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("suppresses custom VAYRA window controls and resize edges on macOS while keeping them on Windows", async () => {
  mocks.isMacDesktop = true;
  await act(async () =>
    root.render(
      <>
        <WindowControls />
        <ChromeWindowStrip />
        <WindowControlButtons t={(k) => k} />
        <WindowResizeEdges />
      </>,
    ),
  );
  expect(host.innerHTML).toBe("");

  mocks.isMacDesktop = false;
  await act(async () =>
    root.render(
      <>
        <WindowControls />
        <ChromeWindowStrip />
        <WindowControlButtons t={(k) => k} />
        <WindowResizeEdges />
      </>,
    ),
  );
  expect(host.querySelectorAll('button[aria-label="chrome.minimize"]').length).toBe(3);
  expect(host.querySelectorAll('button[aria-label="common.close"]').length).toBe(3);
  expect(host.querySelector('[aria-hidden="true"]')).not.toBeNull();
});

it("hides Downloads and Watch Room buttons whenever the source picker drawer is active, and hides custom window buttons on macOS", async () => {
  mocks.isMacDesktop = true;
  mocks.topKind = "detail";
  await act(async () => root.render(<Topbar />));

  expect(host.querySelector('button[aria-label="Downloads"]')).not.toBeNull();
  expect(host.querySelector('button[aria-label="chrome.watchTogether"]')).not.toBeNull();
  expect(host.querySelector('button[aria-label="chrome.minimize"]')).toBeNull();

  mocks.topKind = "picker";
  await act(async () => root.render(<Topbar />));

  expect(host.querySelector('button[aria-label="Downloads"]')).toBeNull();
  expect(host.querySelector('button[aria-label="chrome.watchTogether"]')).toBeNull();
  expect(host.querySelector('button[aria-label="chrome.minimize"]')).toBeNull();
  const header = host.querySelector("header[data-vayra-topbar]");
  expect(header?.className).toContain("pointer-events-none");
  expect(header?.querySelector('[data-tauri-drag-region="true"]')).toBeNull();

  mocks.isMacDesktop = false;
  await act(async () => root.render(<Topbar />));

  expect(host.querySelector('button[aria-label="Downloads"]')).toBeNull();
  expect(host.querySelector('button[aria-label="chrome.watchTogether"]')).toBeNull();
  expect(host.querySelector('button[aria-label="chrome.minimize"]')).not.toBeNull();
});

it("shows topbar reopen and quick search pills and clears sidebar offset when desktop sidebar is hidden", async () => {
  mocks.isMacDesktop = true;
  mocks.topKind = "detail";
  mocks.sidebarCollapsed = true;
  await act(async () => root.render(<Topbar />));

  const reopen = host.querySelector<HTMLButtonElement>("button[data-sidebar-reopen]");
  const searchBtn = host.querySelector<HTMLButtonElement>("button[data-topbar-search-icon]");
  expect(reopen).not.toBeNull();
  expect(reopen?.querySelector('[data-sidebar-icon-state="collapsed"]')).not.toBeNull();
  expect(searchBtn).not.toBeNull();
  expect(host.innerHTML).not.toContain("ps-[84px]");

  act(() => {
    reopen?.click();
  });
  expect(mocks.update).toHaveBeenCalledWith({ sidebarCollapsed: false });
});

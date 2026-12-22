// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { getPlusOpen, MobileShell, setPlusOpen } from "./shell";

const search = vi.hoisted(() => ({ open: true, setOpen: vi.fn() }));
const mocks = vi.hoisted(() => ({ setView: vi.fn(), activeDownloads: 0, platform: "desktop" as "desktop" | "mobile-native" | "web" }));
vi.mock("@/lib/search-context", () => ({ useSearch: () => search }));
vi.mock("@/lib/platform-capabilities", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/platform-capabilities")>();
  return {
    ...actual,
    currentPlatformCapabilities: () => actual.capabilitiesFor(mocks.platform),
  };
});
vi.mock("@/lib/view", () => ({ useView: () => ({ topKind: "home", setView: mocks.setView, player: null }) }));
vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("@/lib/profiles", () => ({ useProfiles: () => ({ activeProfile: null }) }));
vi.mock("@/lib/parental", () => ({ useParental: () => ({ locked: false, hiddenTabs: {} }) }));
vi.mock("@/lib/settings", () => ({ useSettings: () => ({ settings: { harborAvatar: null, hideContent: { anime: false, liveTv: false, sports: false, adult: true } } }) }));
vi.mock("@/lib/download/downloads-store", () => ({ useActiveDownloadCount: () => mocks.activeDownloads }));
vi.mock("@/mobile/mac-now-playing", () => ({ MacNowPlayingBar: () => null, MacRemoteSheet: () => null }));
vi.mock("@/mobile/together-sheet", () => ({ MobileTogetherSheet: () => null }));
vi.mock("@/chrome/sidebar/profile-chip", () => ({
  ProfileChip: () => null,
  ProfileAvatar: () => <span data-testid="profile-avatar" />,
}));
vi.mock("@/mobile/haptics", () => ({ haptic: vi.fn() }));

afterEach(() => {
  act(() => setPlusOpen(false));
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("closes the search page when the Menu tab opens the menu, so the menu is not hidden under it", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(<MobileShell />));
  const menuTab = [...host.querySelectorAll("button")].find((b) => b.textContent === "Menu");
  act(() => menuTab!.click());
  expect(getPlusOpen()).toBe(true);
  expect(search.setOpen).toHaveBeenCalledWith(false);
  // Menu stays a non-modal region so TalkBack can reach the sibling tab bar.
  const menu = host.querySelector("[data-vayra-plus]");
  expect(menu?.getAttribute("role")).toBe("region");
  expect(menu?.getAttribute("aria-modal")).toBeNull();

  const profileTab = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Profile"));
  expect(profileTab).toBeDefined();
  act(() => profileTab!.click());
  expect(mocks.setView).toHaveBeenCalledWith("library");
  act(() => root.unmount());
});

it("omits Live TV, Salons, and IPTV Playlists from Menu on mobile-native while keeping Sports, Downloads, Addons, and Settings", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.platform = "mobile-native";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(<MobileShell />));
  const menuTab = [...host.querySelectorAll("button")].find((b) => b.textContent === "Menu");
  act(() => menuTab!.click());
  const menu = host.querySelector("[data-vayra-plus]");
  const labels = [...(menu?.querySelectorAll("button") ?? [])].map((b) => b.textContent);
  expect(labels).not.toContain("nav.live");
  expect(labels).not.toContain("nav.salons");
  expect(labels).not.toContain("nav.playlists");
  expect(labels).toContain("nav.sports");
  expect(labels).toContain("nav.downloads");
  expect(labels).toContain("nav.addons");
  expect(labels).toContain("nav.settings");
  act(() => root.unmount());
  mocks.platform = "desktop";
});

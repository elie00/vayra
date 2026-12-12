// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { getPlusOpen, MobileShell, setPlusOpen } from "./shell";

const search = vi.hoisted(() => ({ open: true, setOpen: vi.fn() }));
const mocks = vi.hoisted(() => ({ setView: vi.fn(), activeDownloads: 0 }));
vi.mock("@/lib/search-context", () => ({ useSearch: () => search }));
vi.mock("@/lib/view", () => ({ useView: () => ({ topKind: "home", setView: mocks.setView, player: null }) }));
vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("@/lib/profiles", () => ({ useProfiles: () => ({ activeProfile: null }) }));
vi.mock("@/lib/settings", () => ({ useSettings: () => ({ settings: { harborAvatar: null } }) }));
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

// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProfileChip } from "./profile-chip";

const mocks = vi.hoisted(() => ({
  view: "home" as "home" | "library" | "downloads" | "stats",
  activeDownloads: 0,
  setView: vi.fn(),
  openSettings: vi.fn(),
  signOut: vi.fn(),
  onNavigate: vi.fn(),
}));

vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("@/lib/view", () => ({
  useView: () => ({
    view: mocks.view,
    setView: mocks.setView,
    openSettings: mocks.openSettings,
  }),
}));
vi.mock("@/lib/download/downloads-store", () => ({
  useActiveDownloadCount: () => mocks.activeDownloads,
}));
vi.mock("@/lib/profiles", () => ({
  useProfiles: () => ({
    activeProfile: { id: "p1", name: "Gandalf", avatar: null, color: "#fff" },
  }),
}));
vi.mock("@/lib/settings", () => ({
  useSettings: () => ({ settings: { harborAvatar: null } }),
}));
vi.mock("@/lib/vayra-account", () => ({
  useVayraAccount: () => ({ user: null, signOut: mocks.signOut }),
}));
vi.mock("@/components/auth-modal", () => ({
  AuthModal: () => <div data-testid="auth-modal" />,
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.view = "home";
  mocks.activeDownloads = 0;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("ProfileChip", () => {
  it("navigates directly to library on primary click and marks aria-current when library, downloads, or stats is active", async () => {
    await act(async () => root.render(<ProfileChip onNavigate={mocks.onNavigate} />));
    const navBtn = host.querySelector<HTMLButtonElement>('[data-vayra-nav="library"]')!;
    expect(navBtn.getAttribute("aria-current")).toBeNull();

    await act(async () => navBtn.click());
    expect(mocks.setView).toHaveBeenCalledWith("library");
    expect(mocks.onNavigate).toHaveBeenCalledTimes(1);

    for (const activeView of ["library", "downloads", "stats"] as const) {
      mocks.view = activeView;
      await act(async () => root.render(<ProfileChip />));
      expect(
        host.querySelector('[data-vayra-nav="library"]')?.getAttribute("aria-current"),
      ).toBe("page");
    }
  });

  it("shows active download badge when expanded and a dot when collapsed", async () => {
    mocks.activeDownloads = 3;
    await act(async () => root.render(<ProfileChip collapsed={false} />));
    expect(host.querySelector('[data-vayra-nav="library"]')?.textContent).toContain("3");

    await act(async () => root.render(<ProfileChip collapsed />));
    expect(host.querySelector('[data-vayra-nav="library"] span.rounded-full.bg-ink')).not.toBeNull();
  });

  it("renders a borderless flat profile row with name and options button", async () => {
    await act(async () => root.render(<ProfileChip />));
    const navBtn = host.querySelector<HTMLButtonElement>('[data-vayra-nav="library"]')!;
    const wrapper = navBtn.parentElement!;
    expect(wrapper.className).not.toContain("border-edge-soft");
    expect(navBtn.textContent).toContain("Gandalf");
    expect(navBtn.textContent).not.toContain("VAYRA account");
    expect(navBtn.textContent).not.toContain("Local profile");
    expect(host.querySelector('button[aria-label="Profile options"]')).not.toBeNull();
  });

  it("opens quick account menu from Profile options without triggering navigation and routes Edit profile to account settings", async () => {
    await act(async () => root.render(<ProfileChip />));
    const menuBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Profile options"]')!;

    await act(async () => menuBtn.click());
    expect(mocks.setView).not.toHaveBeenCalled();

    const editBtn = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) =>
      b.textContent?.includes("Edit profile"),
    )!;
    await act(async () => editBtn.click());
    expect(mocks.openSettings).toHaveBeenCalledWith("account");
  });
});

// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CommandPalette } from "./command-palette";

const stubs = vi.hoisted(() => ({
  view: { openSettings: vi.fn(), setView: vi.fn(), openPlayer: vi.fn(), player: null },
  validate: vi.fn(), feedback: vi.fn(), mac: true,
  entries: [
    { id: "local", title: "L'Été", season: 2, episode: 3, path: "/demo", status: "done" },
    { id: "partial", title: "L'Été", season: 2, episode: 4, path: "/demo.part", status: "paused" },
  ],
}));
vi.mock("@/lib/view", () => ({ useView: () => stubs.view }));
vi.mock("@/lib/app-feedback", () => ({ emitAppFeedback: stubs.feedback }));
vi.mock("@/lib/platform", () => ({ isMacDesktop: () => stubs.mac, hasNativeDesktopUx: () => true }));
vi.mock("@/lib/platform-capabilities", () => ({ currentPlatformCapabilities: () => ({ nativeDownloads: true }) }));
vi.mock("@/lib/search-context", () => ({ useSearch: () => ({}) }));
vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("@/lib/download/downloads-store", () => ({ downloadSnapshot: () => stubs.entries }));
vi.mock("@/lib/download/offline-playback", () => ({ validatedDownloadSource: stubs.validate }));
vi.mock("@/lib/luma", () => ({
  useLuma: () => ({ document: { preferences: { rememberActivity: false }, resumes: [{ id: "private" }] } }),
}));
vi.mock("@/lib/luma/resume-target", () => ({ resolveLumaResumeTarget: vi.fn() }));
vi.mock("@/lib/parental", () => ({ useParental: () => ({ locked: false, hiddenTabs: {} }) }));
vi.mock("@/lib/profiles", () => ({ useProfiles: () => ({ activeProfile: null }) }));
vi.mock("@/lib/settings", () => ({
  useSettings: () => ({ settings: { hideContent: { anime: false, liveTv: false, sports: false, adult: true } } }),
}));

let root: Root;
const key = (key: string, metaKey = false, target: EventTarget = window) =>
  act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key, metaKey, bubbles: true, cancelable: true })); });
function search() {
  key("k", true);
  const input = document.querySelector("input")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "ete");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  root = createRoot(document.createElement("div"));
  stubs.mac = true;
  act(() => root.render(<CommandPalette />));
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  vi.unstubAllGlobals();
});

it("offers only finished episodes and validates the file before playing", async () => {
  stubs.validate.mockResolvedValue({ url: "local" });
  const input = search();
  expect(document.querySelectorAll('[role="option"]')).toHaveLength(1);
  expect(document.body.textContent).toContain("S2 E03");
  key("Enter", false, input);
  await act(async () => {});
  expect(stubs.validate).toHaveBeenCalledWith(stubs.entries[0]);
  expect(stubs.view.openPlayer).toHaveBeenCalledWith({ url: "local" });
});

it("offers Downloads when file verification fails", async () => {
  stubs.validate.mockResolvedValue(null);
  key("Enter", false, search());
  await act(async () => {});
  expect(stubs.view.openPlayer).not.toHaveBeenCalled();
  stubs.feedback.mock.calls[0][0].action.onAction();
  expect(stubs.view.setView).toHaveBeenCalledWith("downloads");
});

it("discards a late playback result after Escape", async () => {
  let finish!: (value: object) => void;
  stubs.validate.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const input = search();
  key("Enter", false, input);
  key("Escape", false, input);
  await act(async () => { finish({ url: "never-open" }); });
  expect(stubs.view.openPlayer).not.toHaveBeenCalled();
  expect(stubs.feedback).not.toHaveBeenCalled();
});

it("limits navigation shortcuts to macOS and respects modal dialogs", () => {
  const modal = document.createElement("div");
  modal.setAttribute("aria-modal", "true");
  document.body.append(modal);
  key("j", true);
  expect(stubs.view.setView).not.toHaveBeenCalled();
  modal.remove();
  key("j", true);
  key(",", true);
  expect(stubs.view.setView).toHaveBeenCalledWith("downloads");
  expect(stubs.view.openSettings).toHaveBeenCalledTimes(1);
  stubs.mac = false;
  act(() => root.render(<CommandPalette />));
  key(",", true);
  expect(stubs.view.openSettings).toHaveBeenCalledTimes(1);
});

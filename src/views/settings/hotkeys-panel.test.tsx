// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useKeyboardNavigation } from "@/lib/keyboard-navigation";
import { HotkeysPanel } from "./hotkeys-panel";

const updateMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: {
      hotkeys: { playerFullscreen: "g" },
      seekBackStepSec: 10,
      seekForwardStepSec: 10,
      playerEscExitsFullscreen: true,
      playerConfirmLeave: true,
    },
    update: updateMock,
  }),
}));
vi.mock("@/lib/i18n", () => ({
  useT: () => (key: string, vars?: Record<string, string | number>) =>
    Object.entries(vars ?? {}).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), key),
}));

let root: Root;
let host: HTMLDivElement;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  updateMock.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<HotkeysPanel />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.documentElement.removeAttribute("data-hotkey-capturing");
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const names = () => [...host.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "");

it("names each binding after the action it triggers", () => {
  const ctrlZero = names().filter((n) => /\(Ctrl \+ 0\)$/.test(n));
  expect(ctrlZero).toHaveLength(2);
  expect(new Set(ctrlZero).size).toBe(2);
  expect(names()).toContain("Toggle fullscreen (G)");
});

it("tells the reset button of a custom binding which action it resets", () => {
  expect(names()).toContain("Reset to default (Toggle fullscreen)");
});

it("tells the back and forward seek steps apart", () => {
  const steps = names().filter((n) => /(^| )5s$/.test(n));
  expect(steps).toHaveLength(2);
  expect(new Set(steps).size).toBe(2);
});

it("cancels hotkey capture on Escape without letting keyboard-navigation intercept back", async () => {
  const onBack = vi.fn(() => true);
  const onBackToNav = vi.fn();

  function Harness() {
    // Register global keyboard navigation before HotkeysPanel just like App.tsx does.
    useKeyboardNavigation({ onBack, onBackToNav });
    return <HotkeysPanel />;
  }

  await act(async () => root.render(<Harness />));

  const searchBtn = host.querySelector('button[aria-label="Focus search (/)"]') as HTMLButtonElement | null;
  expect(searchBtn).not.toBeNull();

  await act(async () => {
    searchBtn!.click();
  });
  expect(document.documentElement.hasAttribute("data-hotkey-capturing")).toBe(true);
  expect(host.textContent).toContain("Press a key…");

  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });

  expect(onBack).not.toHaveBeenCalled();
  expect(onBackToNav).not.toHaveBeenCalled();
  expect(updateMock).not.toHaveBeenCalled();
  expect(document.documentElement.hasAttribute("data-hotkey-capturing")).toBe(false);
  expect(host.querySelector('button[aria-label="Focus search (/)"]')).not.toBeNull();
});

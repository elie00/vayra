// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { SeekStepBtn } from "./seek-step-btn";

vi.mock("@/lib/settings", () => ({ useSettings: () => ({ settings: {}, update: vi.fn() }) }));
vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("./tooltip", () => ({ Tooltip: ({ children }: { children: ReactNode }) => children }));

it("seeks once for assistive activation or a tap, never for a long press", () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const seek = vi.fn();
  try {
    act(() => root.render(<SeekStepBtn direction="back" seconds={10} onSeekStep={seek} />));
    const button = host.querySelector("button")!;
    act(() => button.click());
    expect(seek).toHaveBeenCalledExactlyOnceWith(-10);
    for (const delay of [100, 450]) {
      act(() => {
        button.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
        vi.advanceTimersByTime(delay);
      });
      act(() => {
        button.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
        button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      });
      expect(seek).toHaveBeenCalledTimes(2);
    }
    expect(host.querySelectorAll("button").length).toBeGreaterThan(1);
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

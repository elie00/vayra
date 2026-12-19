// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { HomeModeArtwork } from "./home-mode-artwork";

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each(["harbor", "classic"] as const)(
  "renders VAYRA artwork without legacy Harbor or Live TV labels (%s)",
  (mode) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(<HomeModeArtwork mode={mode} />));
    expect(host.textContent).toContain("VAYRA");
    expect(host.textContent).not.toMatch(/Harbor/i);
    expect(host.textContent).not.toMatch(/Live TV/i);
    act(() => root.unmount());
  },
);

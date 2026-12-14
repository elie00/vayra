// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Meta } from "@/lib/cinemeta";

vi.mock("@/lib/i18n", () => ({
  useT: () => (key: string) => key,
}));

vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: { instantPlay: true, localPlaybackMode: "ask", spoilerMode: "off" },
    update: vi.fn(),
  }),
}));

vi.mock("@/lib/view", () => ({
  useView: () => ({
    openPicker: vi.fn(),
    replacePlayerSrc: vi.fn(),
  }),
}));

vi.mock("@/lib/debrid/registry", () => ({
  useDebridClients: () => [],
}));

vi.mock("./use-season-browser", () => ({
  useSeasonBrowser: () => ({
    seasons: [1],
    season: 1,
    setSeason: vi.fn(),
    episodes: [],
    loading: false,
  }),
}));

import { EpisodePanel } from "./index";

const META = {
  id: "tt1234567",
  type: "series",
  name: "Test Series",
} as Meta;

let mountedRoot: ReturnType<typeof createRoot> | null = null;

async function renderPanel(open: boolean, corner?: "top-right" | "top-left") {
  const container = document.createElement("div");
  mountedRoot = createRoot(container);
  await act(async () => {
    mountedRoot!.render(
      <EpisodePanel
        open={open}
        onClose={vi.fn()}
        meta={META}
        currentEpisode={undefined}
        corner={corner}
      />,
    );
  });
  return container;
}

const originalScrollTo = Element.prototype.scrollTo;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Element.prototype.scrollTo = vi.fn();
});

afterEach(async () => {
  if (mountedRoot) {
    await act(async () => {
      mountedRoot!.unmount();
    });
    mountedRoot = null;
  }
  Element.prototype.scrollTo = originalScrollTo;
  vi.unstubAllGlobals();
});

describe("EpisodePanel drawer feather visibility", () => {
  it("hides the aside drawer and its feather gradient when closed on the right edge", async () => {
    const container = await renderPanel(false);
    const aside = container.querySelector('aside[role="dialog"]');
    const feather = container.querySelector("[data-episode-drawer-feather]");

    expect(aside).not.toBeNull();
    expect(aside!.className).toContain("invisible");
    expect(aside!.className).toContain("opacity-0");
    expect(aside!.className).toContain("translate-x-full");

    expect(feather).not.toBeNull();
    expect(feather!.className).toContain("opacity-0");
    expect(feather!.className).not.toContain("opacity-100");
  });

  it("hides the aside drawer and its feather gradient when closed on the left edge", async () => {
    const container = await renderPanel(false, "top-left");
    const aside = container.querySelector('aside[role="dialog"]');
    const feather = container.querySelector("[data-episode-drawer-feather]");

    expect(aside).not.toBeNull();
    expect(aside!.className).toContain("invisible");
    expect(aside!.className).toContain("opacity-0");
    expect(aside!.className).toContain("-translate-x-full");

    expect(feather).not.toBeNull();
    expect(feather!.className).toContain("opacity-0");
    expect(feather!.className).not.toContain("opacity-100");
  });

  it("reveals the aside drawer and its feather gradient when open", async () => {
    const container = await renderPanel(true);
    const aside = container.querySelector('aside[role="dialog"]');
    const feather = container.querySelector("[data-episode-drawer-feather]");

    expect(aside).not.toBeNull();
    expect(aside!.className).toContain("visible");
    expect(aside!.className).toContain("opacity-100");
    expect(aside!.className).toContain("translate-x-0");

    expect(feather).not.toBeNull();
    expect(feather!.className).toContain("opacity-100");
  });
});

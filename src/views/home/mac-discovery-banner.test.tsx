// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Meta } from "@/lib/cinemeta";
import { MacDiscoveryBanner } from "./mac-discovery-banner";

vi.mock("@/lib/watchlist", () => ({ useInWatchlist: () => false, toggleWatchlist: vi.fn() }));
const view = { openPicker: vi.fn(), openMeta: vi.fn(), setView: vi.fn() };
vi.mock("@/lib/view", () => ({ useView: () => view }));
vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }));

let host: HTMLDivElement;
let root: Root;

const slides: Meta[] = [
  { id: "tt1", type: "movie", name: "Dune: Part Two", releaseInfo: "2024", imdbRating: "8.5", genres: ["Sci-Fi", "Adventure"], description: "Arrakis rises." },
  { id: "tt2", type: "movie", name: "Arrival", releaseInfo: "2016", imdbRating: "7.9", genres: ["Drama"], description: "Language across time." },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("MacDiscoveryBanner", () => {
  it("does not cycle between failed backdrop and poster requests", () => {
    const item = { ...slides[0], background: "/broken.jpg", poster: "/backup.jpg" };
    act(() => root.render(<MacDiscoveryBanner meta={item} />));
    const artwork = () => host.querySelector<HTMLImageElement>(".feature-art");
    for (const url of [item.background, item.poster]) {
      expect(artwork()?.getAttribute("src")).toBe(url);
      act(() => { artwork()!.dispatchEvent(new Event("error")); });
    }
    expect(artwork()).toBeNull();
    expect(host.querySelector("h2")?.textContent).toBe(item.name);
  });

  it("supports direct playback and keeps keyboard focus on the selected frame", () => {
    act(() => root.render(<MacDiscoveryBanner items={slides} />));
    const play = [...host.querySelectorAll("button")].find(b => b.textContent === "Play")!;
    act(() => play.click());
    expect(view.openPicker).toHaveBeenCalledWith(slides[0], undefined, { autoPlay: true, resume: true });
    const frames = host.querySelectorAll<HTMLButtonElement>(".feature-frames button");
    frames[0].focus();
    act(() => { frames[0].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
    expect(document.activeElement).toBe(frames[1]);
    expect(frames[1].getAttribute("aria-pressed")).toBe("true");
  });

  it("cycles through discovery slides and routes detail and explore actions", () => {
    act(() => root.render(<MacDiscoveryBanner items={slides} />));
    expect(host.querySelector("h2")?.textContent).toBe("Dune: Part Two");
    expect(host.textContent).toContain("01 / 02");

    const next = host.querySelector<HTMLButtonElement>('button[aria-label="common.next"]')!;
    act(() => next.click());
    expect(host.querySelector("h2")?.textContent).toBe("Arrival");
    expect(host.textContent).toContain("02 / 02");

    const details = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("View details"),
    )!;
    act(() => details.click());
    expect(view.openMeta).toHaveBeenCalledWith(slides[1]);

    const explore = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Explore",
    )!;
    act(() => explore.click());
    expect(view.setView).toHaveBeenCalledWith("discover");
  });
});

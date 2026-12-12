// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Meta } from "@/lib/cinemeta";
import { MacDiscoveryBanner } from "./mac-discovery-banner";

const logoMocks = vi.hoisted(() => ({
  peekCachedLogo: vi.fn<(key: string, meta: Meta) => string | undefined>(),
  resolveLogo: vi.fn<(key: string, meta: Meta) => Promise<string | undefined>>(),
}));

vi.mock("@/lib/logo", () => ({
  peekCachedLogo: (...args: [string, Meta]) => logoMocks.peekCachedLogo(...args),
  resolveLogo: (...args: [string, Meta]) => logoMocks.resolveLogo(...args),
}));
vi.mock("@/lib/settings", () => ({ useSettings: () => ({ settings: { tmdbKey: "test-key" } }) }));
vi.mock("@/lib/watchlist", () => ({ useInWatchlist: () => false, toggleWatchlist: vi.fn() }));
const view = { openPicker: vi.fn(), openMeta: vi.fn(), setView: vi.fn() };
vi.mock("@/lib/view", () => ({ useView: () => view }));
vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }));

let host: HTMLDivElement;
let root: Root;

const slides: Meta[] = [
  { id: "tt1", type: "movie", name: "Dune: Part Two", releaseInfo: "2024", imdbRating: "8.5", genres: ["Sci-Fi", "Adventure"], description: "Arrakis rises." },
  { id: "tt2", type: "series", name: "Arrival", releaseInfo: "2016", imdbRating: "7.9", genres: ["Drama"], description: "Language across time." },
];

beforeEach(() => {
  vi.clearAllMocks();
  logoMocks.peekCachedLogo.mockReturnValue(undefined);
  logoMocks.resolveLogo.mockResolvedValue(undefined);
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

  it("renders official title logo when resolved and falls back to heading when absent or broken", async () => {
    logoMocks.peekCachedLogo.mockImplementation((_key, item) =>
      item.id === "tt1" ? "https://image.tmdb.org/t/p/w500/dune-logo.png" : undefined,
    );
    logoMocks.resolveLogo.mockImplementation(async (_key, item) =>
      item.id === "tt2" ? "https://image.tmdb.org/t/p/w500/arrival-logo.png" : undefined,
    );

    await act(async () => root.render(<MacDiscoveryBanner items={slides} />));
    let logoImg = host.querySelector<HTMLImageElement>("img.feature-logo");
    expect(logoImg?.getAttribute("src")).toBe("https://image.tmdb.org/t/p/w500/dune-logo.png");
    expect(logoImg?.getAttribute("alt")).toBe("Dune: Part Two");
    expect(host.querySelector("h2")).toBeNull();

    act(() => { logoImg!.dispatchEvent(new Event("error")); });
    expect(host.querySelector("img.feature-logo")).toBeNull();
    expect(host.querySelector("h2")?.textContent).toBe("Dune: Part Two");

    const dots = host.querySelectorAll<HTMLButtonElement>(".feature-dots button");
    await act(async () => { dots[1].click(); });
    logoImg = host.querySelector<HTMLImageElement>("img.feature-logo");
    expect(logoImg?.getAttribute("src")).toBe("https://image.tmdb.org/t/p/w500/arrival-logo.png");
    expect(logoImg?.getAttribute("alt")).toBe("Arrival");
    expect(host.querySelector("h2")).toBeNull();
  });

  it("supports direct playback and keyboard navigation across dot indicators", () => {
    act(() => root.render(<MacDiscoveryBanner items={slides} />));
    const play = [...host.querySelectorAll("button")].find(b => b.textContent === "Play")!;
    act(() => play.click());
    expect(view.openPicker).toHaveBeenCalledWith(slides[0], undefined, { autoPlay: true, resume: true });

    const dots = host.querySelectorAll<HTMLButtonElement>(".feature-dots button");
    expect(dots).toHaveLength(2);
    expect(dots[0].getAttribute("aria-pressed")).toBe("true");
    expect(dots[1].getAttribute("aria-pressed")).toBe("false");

    dots[0].focus();
    act(() => { dots[0].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
    expect(document.activeElement).toBe(dots[1]);
    expect(dots[1].getAttribute("aria-pressed")).toBe("true");
    expect(dots[0].getAttribute("aria-pressed")).toBe("false");

    act(() => { dots[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    expect(document.activeElement).toBe(dots[0]);
    expect(dots[0].getAttribute("aria-pressed")).toBe("true");
  });

  it("omits the heading bar and synopsis while displaying clean facts and routing detail actions", () => {
    act(() => root.render(<MacDiscoveryBanner items={slides} />));
    expect(host.textContent).not.toContain("Explore");
    expect(host.textContent).not.toContain("Tonight on VAYRA");
    expect(host.textContent).not.toContain("Arrakis rises.");
    expect(host.querySelector(".feature-heading")).toBeNull();
    expect(host.querySelector(".feature-story p")).toBeNull();

    const facts = host.querySelector(".feature-facts")?.textContent ?? "";
    expect(facts).toContain("Movie");
    expect(facts).toContain("2024");
    expect(facts).toContain("Sci-Fi");
    expect(facts).toContain("Adventure");
    expect(facts).toContain("8.5");

    const dots = host.querySelectorAll<HTMLButtonElement>(".feature-dots button");
    act(() => { dots[1].click(); });
    expect(host.querySelector("h2")?.textContent).toBe("Arrival");
    expect(host.querySelector(".feature-facts")?.textContent).toContain("Series");

    const details = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("View details"),
    )!;
    act(() => details.click());
    expect(view.openMeta).toHaveBeenCalledWith(slides[1]);
  });
});

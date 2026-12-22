// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { detectIntent } from "@/lib/search";
import { saveLocalCw, clearLocalCw } from "@/lib/local-cw";
import { saveResumeMs, clearResume } from "@/lib/resume";
import { runtimeRange } from "@/views/filter/rails-config";

const mocks = vi.hoisted(() => ({
  openMeta: vi.fn(),
  openPicker: vi.fn(),
  openPlayer: vi.fn(),
  openFilter: vi.fn(),
  downloads: [] as Array<{
    id: string;
    metaId: string;
    title: string;
    subtitle: string | null;
    poster: string | null;
    season: number | null;
    episode: number | null;
    streamLabel: string | null;
    url: string;
    path: string;
    status: string;
    receivedBytes: number;
    totalBytes: number | null;
    ratio: number;
    bytesPerSec: number;
    error: string | null;
    startedAt: number;
    aliases?: string[];
  }>,
  validatedDownloadSource: vi.fn(),
}));

vi.mock("@/lib/i18n", () => ({
  useT: () => (key: string, vars?: Record<string, string | number>) => {
    let out = key;
    for (const [k, v] of Object.entries(vars ?? {})) out = out.replaceAll(`{${k}}`, String(v));
    return out;
  },
}));

vi.mock("@/lib/view", () => ({
  useView: () => ({
    openMeta: mocks.openMeta,
    openPicker: mocks.openPicker,
    openPlayer: mocks.openPlayer,
    openFilter: mocks.openFilter,
  }),
}));

vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: { tmdbKey: "", region: "FR", streaming: {} },
    update: vi.fn(),
  }),
}));

vi.mock("@/lib/download/downloads-store", () => ({
  downloadSnapshot: () => mocks.downloads,
}));

vi.mock("@/lib/download/offline-playback", () => ({
  validatedDownloadSource: (...args: unknown[]) => mocks.validatedDownloadSource(...args),
}));

import {
  resolvePersonalCollection,
  resolveTimeBudgetSuggestions,
} from "@/lib/search-personal-intent";
import { PersonalIntentPanel } from "@/components/search/personal-intent-panel";

let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  localStorage.clear();
  mocks.downloads = [];
  mocks.validatedDownloadSource.mockResolvedValue(null);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  document.body.innerHTML = "";
  clearLocalCw("tt_short_rem");
  clearLocalCw("tt_long_rem");
  clearLocalCw("tt_stale");
  clearResume("tt_short_rem");
  clearResume("tt_dl_ep", 1, 2);
  vi.unstubAllGlobals();
});

describe("P2-A: detectIntent time-budget & personal queries", () => {
  it("parses French and English time budgets with optional offline and genre hints", () => {
    expect(detectIntent("j'ai 37 minutes")).toMatchObject({
      kind: "time_budget",
      maxMinutes: 37,
    });
    expect(detectIntent("moins de 2 heures")).toMatchObject({
      kind: "time_budget",
      maxMinutes: 120,
    });
    expect(detectIntent("thriller moins de 1h30")).toMatchObject({
      kind: "time_budget",
      maxMinutes: 90,
      genre: "Thriller",
    });
    expect(detectIntent("35 min hors ligne")).toMatchObject({
      kind: "time_budget",
      maxMinutes: 35,
      preferOffline: true,
    });
    expect(detectIntent("under 45 minutes")).toMatchObject({
      kind: "time_budget",
      maxMinutes: 45,
    });
    // Does not hijack normal titles or plain years.
    expect(detectIntent("1972")).toMatchObject({ kind: "year", year: 1972 });
    expect(detectIntent("12 Angry Men")).toBeNull();
    expect(detectIntent("60 Seconds")).toBeNull();
  });

  it("parses French and English personal library scopes", () => {
    expect(detectIntent("téléchargés")).toMatchObject({ kind: "personal", scope: "downloads" });
    expect(detectIntent("hors ligne")).toMatchObject({ kind: "personal", scope: "downloads" });
    expect(detectIntent("en cours")).toMatchObject({ kind: "personal", scope: "in_progress" });
    expect(detectIntent("séries commencées mais jamais terminées")).toMatchObject({
      kind: "personal",
      scope: "in_progress",
    });
    expect(detectIntent("abandonnés")).toMatchObject({ kind: "personal", scope: "abandoned" });
    expect(detectIntent("mes favoris")).toMatchObject({ kind: "personal", scope: "favorites" });
    expect(detectIntent("watchlist")).toMatchObject({ kind: "personal", scope: "watchlist" });
  });

  it("maps short runtime filters (< 60 min) accurately in rails-config", () => {
    expect(runtimeRange(37)).toEqual({ lo: 10, hi: 37 });
    expect(runtimeRange(90)).toEqual({ lo: 80, hi: 120 });
  });
});

describe("P2-A: resolveTimeBudgetSuggestions & PersonalIntentPanel", () => {
  it("matches in-progress titles with <= N min left and prioritizes offline copies when offline", () => {
    const now = Date.now();
    // Movie with 24 min remaining (96/120 min) — fits 37 min!
    saveLocalCw({
      id: "tt_short_rem",
      type: "movie",
      name: "Shutter Island",
      positionMs: 96 * 60_000,
      durationMs: 120 * 60_000,
      t: now - 1000,
    });
    // Movie with 80 min remaining — exceeds 37 min!
    saveLocalCw({
      id: "tt_long_rem",
      type: "movie",
      name: "Dune Part Two",
      positionMs: 85 * 60_000,
      durationMs: 165 * 60_000,
      t: now,
    });
    // Downloaded episode with 30 min remaining — fits 37 min & offline!
    saveResumeMs("tt_dl_ep", 10 * 60_000, 1, 2, 40 * 60_000);
    mocks.downloads = [
      {
        id: "dl-ep2",
        metaId: "tt_dl_ep",
        title: "The Bear",
        subtitle: "S01E02",
        poster: null,
        season: 1,
        episode: 2,
        streamLabel: "1080p",
        url: "https://example.invalid/ep2.mkv",
        path: "/downloads/the-bear-s01e02.mkv",
        status: "done",
        receivedBytes: 1024,
        totalBytes: 1024,
        ratio: 1,
        bytesPerSec: 0,
        error: null,
        startedAt: now - 500,
      },
    ];

    const onlineFits = resolveTimeBudgetSuggestions({ maxMinutes: 37, offline: false });
    expect(onlineFits.map((x) => x.meta.id)).toEqual(["tt_dl_ep", "tt_short_rem"]);
    expect(onlineFits.some((x) => x.meta.id === "tt_long_rem")).toBe(false);

    const offlineFits = resolveTimeBudgetSuggestions({ maxMinutes: 37, offline: true });
    expect(offlineFits.map((x) => x.meta.id)).toEqual(["tt_dl_ep"]);
    expect(offlineFits[0].offline).toBe(true);
  });

  it("resolves stale/abandoned series (> 30 days) and profile favorites", () => {
    const now = Date.now();
    saveLocalCw({
      id: "tt_stale",
      type: "series",
      name: "The Sopranos",
      season: 2,
      episode: 4,
      positionMs: 20 * 60_000,
      durationMs: 55 * 60_000,
      t: now - 45 * 86_400_000,
    });
    localStorage.setItem(
      "harbor.favorites.v1.default",
      JSON.stringify([{ id: "tt0133093", type: "movie", name: "The Matrix", addedAt: now }]),
    );

    const abandoned = resolvePersonalCollection("abandoned", { now });
    expect(abandoned.map((x) => x.meta.id)).toEqual(["tt_stale"]);

    const favs = resolvePersonalCollection("favorites", { now });
    expect(favs.map((x) => x.meta.id)).toEqual(["tt0133093"]);
  });

  it("renders PersonalIntentPanel with one-click Resume and Browse catalog filter", async () => {
    saveLocalCw({
      id: "tt_short_rem",
      type: "movie",
      name: "Shutter Island",
      positionMs: 96 * 60_000,
      durationMs: 120 * 60_000,
      t: Date.now(),
    });
    const onClose = vi.fn();

    await act(async () => {
      root!.render(
        <PersonalIntentPanel
          intent={{ kind: "time_budget", maxMinutes: 37, label: "Fits in 37 min" }}
          onClose={onClose}
        />,
      );
    });

    expect(document.body.textContent).toContain("Fits in 37 min");
    expect(document.body.textContent).toContain("Shutter Island");
    expect(document.body.textContent).toContain("24 min left");

    const resumeBtn = Array.from(document.querySelectorAll("button")).find((b) =>
      b.getAttribute("aria-label")?.includes("Shutter Island"),
    )!;
    await act(async () => resumeBtn.click());
    expect(mocks.openPicker).toHaveBeenCalledWith(
      expect.objectContaining({ id: "tt_short_rem", name: "Shutter Island" }),
      undefined,
      { autoPlay: true, resume: true },
    );
    expect(onClose).toHaveBeenCalledTimes(1);

    const browseBtn = Array.from(document.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Browse catalog"),
    )!;
    await act(async () => browseBtn.click());
    expect(mocks.openFilter).toHaveBeenCalledWith({
      kind: "runtime",
      mediaType: "movie",
      value: 37,
    });
  });
});

// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dismissCw,
  dismissCwById,
  isCwDismissed,
  isCwDismissedId,
  restoreDismissedCw,
  undismissCw,
} from "@/lib/cw-dismiss";
import { localCwEntry, saveLocalCw } from "@/lib/local-cw";
import { lumaStore } from "@/lib/luma";
import { readResumeEntry, saveResumeMs } from "@/lib/resume";
import type { LibraryItem } from "@/lib/stremio";
import { HistoryTab } from "./history-tab";
import { useWatchlistData } from "./use-watchlist-data";

const mocks = vi.hoisted(() => ({
  library: vi.fn<() => Promise<LibraryItem[]>>(async () => []),
  libraryGetOne: vi.fn<() => Promise<LibraryItem | null>>(async () => null),
  libraryPut: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  removeStremioBookmark: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  removeStremioHistoryItem: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  removeStremioLibraryItem: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  openMeta: vi.fn(),
  setView: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ authKey: "auth-1", user: { _id: "u1", email: "a@b.test" } }),
}));
vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: { libraryBookmarkedOnly: false, librarySort: "recent", tmdbKey: "" },
    update: vi.fn(),
  }),
}));
vi.mock("@/lib/i18n", () => ({
  useT: () => (k: string, vars?: Record<string, unknown>) =>
    vars ? k.replace(/\{(\w+)\}/g, (_, n: string) => String(vars[n] ?? "")) : k,
}));
vi.mock("@/lib/view", () => ({
  useView: () => ({ setView: mocks.setView, openMeta: mocks.openMeta }),
}));
vi.mock("@/lib/trakt/provider", () => ({ useTrakt: () => ({ isConnected: false }) }));
vi.mock("@/lib/trakt/watchlist", () => ({ fetchWatchlist: vi.fn(async () => []) }));
vi.mock("@/lib/trakt/history", () => ({ fetchWatchedHistory: vi.fn(async () => []) }));
vi.mock("@/lib/context-menu", () => ({ useContextMenu: () => ({ open: vi.fn() }) }));
vi.mock("@/views/home/home-snapshot", () => ({
  readLibrarySnapshot: () => null,
  writeLibrarySnapshot: vi.fn(),
}));
vi.mock("@/lib/stremio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/stremio")>();
  return {
    ...actual,
    library: () => mocks.library(),
    libraryGetOne: () => mocks.libraryGetOne(),
    libraryPut: (...args: unknown[]) => mocks.libraryPut(...args),
    removeStremioBookmark: (...args: unknown[]) => mocks.removeStremioBookmark(...args),
    removeStremioHistoryItem: (...args: unknown[]) => mocks.removeStremioHistoryItem(...args),
    removeStremioLibraryItem: (...args: unknown[]) => mocks.removeStremioLibraryItem(...args),
  };
});

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("Watchlist <-> History independence & non-destructive CW dismiss", () => {
  it("removing from Watchlist calls removeStremioBookmark instead of removeStremioLibraryItem", async () => {
    const bookmarkedItem: LibraryItem = {
      _id: "tt111",
      type: "movie",
      name: "Bookmarked With Progress",
      removed: false,
      temp: false,
      _ctime: "2026-12-01T00:00:00Z",
      _mtime: "2026-12-01T00:00:00Z",
      state: { timeOffset: 1_200_000, duration: 5_400_000 },
    };
    mocks.library.mockResolvedValue([bookmarkedItem]);

    let removeFn!: (id: string) => Promise<void>;
    function WatchlistProbe() {
      const { handleRemove } = useWatchlistData();
      removeFn = handleRemove;
      return null;
    }

    await act(async () => root.render(<WatchlistProbe />));
    await flush();
    await act(async () => removeFn("tt111"));

    expect(mocks.removeStremioBookmark).toHaveBeenCalledWith("auth-1", "tt111");
    expect(mocks.removeStremioLibraryItem).not.toHaveBeenCalled();
  });

  it("removing from History clears progress via removeStremioHistoryItem without removing Watchlist bookmark and removes local/LUMA items", async () => {
    const stremioWatched: LibraryItem = {
      _id: "tt222",
      type: "movie",
      name: "Stremio Watched",
      removed: false,
      temp: false,
      _ctime: "2026-12-01T00:00:00Z",
      _mtime: new Date().toISOString(),
      state: { timeOffset: 900_000, duration: 5_400_000, flaggedWatched: 0 },
    };
    mocks.library.mockResolvedValue([stremioWatched]);
    saveLocalCw({
      id: "tt333",
      type: "movie",
      name: "Local Only Movie",
      positionMs: 400_000,
      durationMs: 3_600_000,
      t: Date.now(),
    });
    lumaStore().recordProgress({
      meta: { id: "tt444", type: "movie", name: "LUMA Completed Movie" },
      positionMs: 3_500_000,
      durationMs: 3_600_000,
      updatedAt: Date.now(),
    });

    await act(async () => root.render(<HistoryTab />));
    await flush();

    expect(host.textContent).toContain("Stremio Watched");
    expect(host.textContent).toContain("Local Only Movie");
    expect(host.textContent).toContain("LUMA Completed Movie");

    // Remove the Stremio item (two clicks: arm + confirm)
    const cardButtons = [...host.querySelectorAll('button[aria-label="Remove from library"]')];
    expect(cardButtons.length).toBeGreaterThanOrEqual(3);

    // Click first card remove twice to confirm
    await act(async () => {
      (cardButtons[0] as HTMLButtonElement).click();
    });
    const confirmBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Confirm remove from library"]',
    )!;
    await act(async () => {
      confirmBtn.click();
    });
    await flush();

    expect(mocks.removeStremioLibraryItem).not.toHaveBeenCalled();

    // Remove remaining local/LUMA cards as well
    while (true) {
      const btn = host.querySelector<HTMLButtonElement>('button[aria-label="Remove from library"]');
      if (!btn) break;
      await act(async () => btn.click());
      const conf = host.querySelector<HTMLButtonElement>(
        'button[aria-label="Confirm remove from library"]',
      );
      if (conf) {
        await act(async () => conf.click());
      }
      await flush();
    }

    expect(mocks.removeStremioHistoryItem).toHaveBeenCalledWith("auth-1", "tt222");
    expect(localCwEntry("tt333")).toBeNull();
    expect(
      lumaStore()
        .getSnapshot()
        .document.completed?.some((c) => c.ref.kind === "catalog" && c.ref.metaId === "tt444"),
    ).toBe(false);
  });

  it("dismissCw persists across reloads, leaves resumeMs/localCw/LUMA intact, and reappears immediately on Play", () => {
    const meta = { id: "tt555", type: "movie" as const, name: "Dismissible Movie" };
    saveResumeMs(meta.id, 1_200_000, undefined, undefined, 5_400_000);
    saveLocalCw({
      id: meta.id,
      type: "movie",
      name: meta.name,
      positionMs: 1_200_000,
      durationMs: 5_400_000,
      t: Date.now(),
    });
    lumaStore().recordProgress({
      meta,
      positionMs: 1_200_000,
      durationMs: 5_400_000,
      updatedAt: Date.now(),
    });

    const item: LibraryItem = {
      _id: meta.id,
      type: "movie",
      name: meta.name,
      removed: false,
      temp: false,
      _ctime: "",
      _mtime: "",
      state: { timeOffset: 1_200_000, duration: 5_400_000 },
    };

    dismissCw(item, "auth-1");
    expect(isCwDismissed(item)).toBe(true);
    expect(isCwDismissedId(meta.id)).toBe(true);
    // Non-destructive: resume points & remote libraryPut are untouched
    expect(readResumeEntry(meta.id)?.ms).toBe(1_200_000);
    expect(localCwEntry(meta.id)?.positionMs).toBe(1_200_000);
    expect(
      lumaStore()
        .getSnapshot()
        .document.resumes.some((r) => r.ref.kind === "catalog" && r.ref.metaId === meta.id),
    ).toBe(true);
    expect(mocks.libraryPut).not.toHaveBeenCalled();

    // Persisted under harbor.cw.dismissed.v1
    const storedKeys = Object.keys(localStorage).filter((k) =>
      k.startsWith("harbor.cw.dismissed.v1"),
    );
    expect(storedKeys.length).toBe(1);
    expect(JSON.parse(localStorage.getItem(storedKeys[0])!)).toContain(meta.id);

    // Undo restores without touching resume
    restoreDismissedCw(item, "auth-1");
    expect(isCwDismissed(item)).toBe(false);

    // Dismiss again, then playing the title (LUMA recordProgress / undismissCw) makes it reappear immediately
    dismissCwById(meta.id);
    expect(isCwDismissedId(meta.id)).toBe(true);
    lumaStore().recordProgress({
      meta,
      positionMs: 1_250_000,
      durationMs: 5_400_000,
      updatedAt: Date.now(),
    });
    expect(isCwDismissed(item)).toBe(false);
    expect(isCwDismissedId(meta.id)).toBe(false);

    dismissCwById("tt666");
    expect(isCwDismissedId("tt666")).toBe(true);
    undismissCw("tt666");
    expect(isCwDismissedId("tt666")).toBe(false);
  });
});

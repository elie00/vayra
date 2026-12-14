// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DownloadItem } from "@/lib/download/downloads-store";
import { DownloadsView } from "./downloads";

const mocks = vi.hoisted(() => ({
  items: [] as DownloadItem[],
  remove: vi.fn(),
  canGoBack: false,
  goBack: vi.fn(),
  openMeta: vi.fn(),
  meta: null as { id: string; name: string } | null,
}));
vi.mock("@/lib/download/downloads-store", () => ({ useDownloads: () => mocks.items, removeDownload: mocks.remove, revealDownload: vi.fn(), pauseDownload: vi.fn(), resumeDownload: vi.fn(), cancelDownload: vi.fn(), prioritizeDownload: vi.fn() }));
vi.mock("@/components/poster", () => ({ Poster: () => null, usePosterChain: () => ({ src: undefined, onError: vi.fn() }) }));
vi.mock("@/lib/settings", () => ({ useSettings: () => ({ settings: {} }) }));
vi.mock("@/lib/view", () => ({
  useView: () => ({
    setView: vi.fn(),
    openPlayer: vi.fn(),
    canGoBack: mocks.canGoBack,
    goBack: mocks.goBack,
    openMeta: mocks.openMeta,
    meta: mocks.meta,
  }),
}));
vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key, t: (key: string) => key, getUiLanguage: () => "fr" }));
vi.mock("./downloads/download-dir-bar", () => ({ DownloadDirBar: () => null }));
let host: HTMLDivElement;
let root: Root;
const byText = (text: string, scope: ParentNode = document) => Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find((button) => (button.getAttribute("aria-label") ?? button.textContent) === text)!;
const click = async (button: HTMLButtonElement) => act(async () => { button.focus(); button.click(); });
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(function (this: HTMLElement) { return this.parentElement; });
  mocks.items = [{ id: "fixture", metaId: "fiction", title: "Fixture film", season: null, status: "done", receivedBytes: 42, path: "/fixtures/file.mkv" } as DownloadItem];
  mocks.remove.mockReset().mockResolvedValue(false);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<DownloadsView />));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("confirms before deleting from the full list and makes failed deletion visible in attention", async () => {
  await click(host.querySelector<HTMLButtonElement>('[aria-label="Delete download and file"]')!);
  expect(mocks.remove).not.toHaveBeenCalled();
  expect(document.activeElement?.textContent).toBe("Cancel");
  await click(byText("Cancel", document.querySelector('[role="dialog"]')!));
  expect(mocks.remove).not.toHaveBeenCalled();
  mocks.items = [{ ...mocks.items[0], status: "removal-error", error: "permission denied" }];
  await act(async () => root.render(<DownloadsView />));
  await click(byText("Needs attention"));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Check folder permissions");
  expect(host.querySelector('[aria-label="Resume download"]')).toBeNull();
  expect(host.querySelector('[aria-label="Watch offline"]')).toBeNull();
  await click(host.querySelector<HTMLButtonElement>('[aria-label="Retry deletion"]')!);
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.querySelectorAll("button")).toHaveLength(2);
  await click(byText("Delete", dialog));
  expect(mocks.remove).toHaveBeenCalledWith("fixture");
});

it("keeps confirmation mounted when a ready-filtered row disappears during removal", async () => {
  await click(byText("Ready to watch"));
  await click(host.querySelector<HTMLButtonElement>('[aria-label="Delete download and file"]')!);
  mocks.items = [{ ...mocks.items[0], status: "removing" }];
  await act(async () => root.render(<DownloadsView />));
  expect(host.querySelector('[aria-label="Delete download and file"]')).toBeNull();
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  await click(byText("Cancel", document.querySelector('[role="dialog"]')!));
  expect(document.activeElement).toBe(host.querySelector("h1"));
});

it("keeps focus on pause/resume across state changes", async () => {
  mocks.items = [{ ...mocks.items[0], status: "downloading" }];
  await act(async () => root.render(<DownloadsView />));
  host.querySelector<HTMLButtonElement>('[aria-label="Pause download"]')!.focus();
  mocks.items = [{ ...mocks.items[0], status: "paused" }];
  await act(async () => root.render(<DownloadsView />));
  expect(document.activeElement).toBe(host.querySelector('[aria-label="Resume download"]'));
  mocks.items = [{ ...mocks.items[0], status: "downloading" }];
  await act(async () => root.render(<DownloadsView />));
  expect(document.activeElement).toBe(host.querySelector('[aria-label="Pause download"]'));
});

it("restores focus to the active filter when its focused row leaves that category", async () => {
  mocks.items = [{ ...mocks.items[0], status: "downloading" }];
  await act(async () => root.render(<DownloadsView />));
  await click(byText("Downloading"));
  host.querySelector<HTMLButtonElement>('[aria-label="Pause download"]')!.focus();
  mocks.items = [{ ...mocks.items[0], status: "paused" }];
  await act(async () => root.render(<DownloadsView />));
  expect(document.activeElement).toBe(byText("Downloading"));
});

it("does not steal focus from another control when a download changes category", async () => {
  mocks.items = [{ ...mocks.items[0], status: "downloading" }];
  await act(async () => root.render(<DownloadsView />));
  await click(byText("Downloading"));
  host.querySelector<HTMLButtonElement>('[aria-label="Pause download"]')!.focus();
  const outside = document.createElement("button"); document.body.append(outside);
  try {
    outside.focus();
    mocks.items = [{ ...mocks.items[0], status: "paused" }];
    await act(async () => root.render(<DownloadsView />));
    expect(document.activeElement).toBe(outside);
  } finally { outside.remove(); }
});

it("deletes several episodes of a show together after one confirmation", async () => {
  const episode = (n: number) => ({ id: `ep${n}`, metaId: "show", title: "Fixture show", subtitle: `S01E0${n}`, season: 1, episode: n, status: "done", receivedBytes: 42, path: `/fixtures/e${n}.mkv`, startedAt: n } as DownloadItem);
  mocks.items = [episode(1), episode(2), episode(3)];
  mocks.remove.mockResolvedValue(true);
  await act(async () => root.render(<DownloadsView />));
  await click(byText("Select"));
  const box = (n: number) => host.querySelector<HTMLInputElement>(`input[type="checkbox"][aria-label="S01E0${n}"]`)!;
  await act(async () => { box(1).click(); box(3).click(); });
  await click(byText("Delete selected ({n})"));
  expect(mocks.remove).not.toHaveBeenCalled();
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.querySelectorAll("button")).toHaveLength(2);
  expect(dialog.textContent).toContain("S01E01");
  expect(dialog.textContent).toContain("S01E03");
  expect(dialog.textContent).not.toContain("S01E02");
  await click(byText("Delete ({n})", dialog));
  expect(mocks.remove.mock.calls.map(([id]) => id).sort()).toEqual(["ep1", "ep3"]);
});

it("selects every episode of a show at once", async () => {
  mocks.items = [1, 2].map((n) => ({ id: `ep${n}`, metaId: "show", title: "Fixture show", subtitle: `S01E0${n}`, season: 1, episode: n, status: "done", receivedBytes: 42, path: `/fixtures/e${n}.mkv`, startedAt: n } as DownloadItem));
  await act(async () => root.render(<DownloadsView />));
  await click(byText("Select"));
  await click(byText("Select all"));
  const boxes = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
  expect(boxes.length).toBe(2);
  expect(boxes.every((b) => b.checked)).toBe(true);
  await click(byText("Cancel"));
  expect(host.querySelector('input[type="checkbox"]')).toBeNull();
});

it("hides top status pills on all download rows while keeping inline status details", async () => {
  mocks.items = [
    { id: "d1", metaId: "m1", title: "Active Movie", season: null, status: "downloading", ratio: 0.25, receivedBytes: 100, totalBytes: 400, bytesPerSec: 10, path: "/a.mkv", startedAt: 1 } as DownloadItem,
    { id: "d2", metaId: "m2", title: "Ready Movie", season: null, status: "done", ratio: 1, receivedBytes: 400, totalBytes: 400, bytesPerSec: 0, path: "/b.mkv", startedAt: 2 } as DownloadItem,
    { id: "d3", metaId: "m3", title: "Paused Movie", season: null, status: "paused", ratio: 0.5, receivedBytes: 200, totalBytes: 400, bytesPerSec: 0, path: "/c.mkv", startedAt: 3 } as DownloadItem,
    { id: "d4", metaId: "m4", title: "Waiting Film", season: null, status: "queued", ratio: 0, receivedBytes: 0, totalBytes: null, bytesPerSec: 0, path: "/d.mkv", startedAt: 4 } as DownloadItem,
    { id: "d5", metaId: "m5", title: "Failed Film", season: null, status: "error", ratio: 0.1, receivedBytes: 40, totalBytes: 400, bytesPerSec: 0, error: "timeout", path: "/e.mkv", startedAt: 5 } as DownloadItem,
  ];
  await act(async () => root.render(<DownloadsView />));
  const rows = Array.from(host.querySelectorAll("li"));
  const rowByTitle = (title: string) => rows.find((r) => r.textContent?.includes(title))!;
  expect(rowByTitle("Active Movie").textContent).not.toContain("Downloading");
  expect(rowByTitle("Ready Movie").textContent).not.toContain("Ready to watch");
  expect(rowByTitle("Ready Movie").textContent).toContain("Saved");
  expect(rowByTitle("Paused Movie").textContent).not.toContain("Download paused");
  expect(rowByTitle("Paused Movie").textContent).toContain("Paused at {pct}%");
  expect(rowByTitle("Waiting Film").textContent).not.toContain("Queued");
  expect(rowByTitle("Waiting Film").textContent).toContain("Waiting for a free slot");
  expect(rowByTitle("Failed Film").textContent).not.toContain("Needs retry");
});

it("returns to the originating show when clicking the show group header", async () => {
  mocks.canGoBack = true;
  mocks.meta = { id: "kitsu:123", name: "Black Clover" };
  mocks.goBack.mockClear();
  mocks.openMeta.mockClear();
  mocks.items = [
    { id: "ep7", metaId: "kitsu:123", title: "Black Clover Season 2", subtitle: "S2 · E07", season: 2, episode: 7, status: "downloading", ratio: 0.2, receivedBytes: 10, totalBytes: 100, bytesPerSec: 5, path: "/ep7.mkv", startedAt: 10 } as DownloadItem,
  ];
  try {
    await act(async () => root.render(<DownloadsView />));
    const showBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
      b.textContent?.includes("Black Clover Season 2"),
    )!;
    await click(showBtn);
    expect(mocks.goBack).toHaveBeenCalledTimes(1);

    mocks.canGoBack = false;
    await act(async () => root.render(<DownloadsView />));
    await click(showBtn);
    expect(mocks.openMeta).toHaveBeenCalledWith(
      expect.objectContaining({ id: "kitsu:123", name: "Black Clover Season 2" }),
      { episodeHint: { season: 2, episode: 7 } },
    );
  } finally {
    mocks.canGoBack = false;
    mocks.meta = null;
  }
});

it("navigates to movie details when clicking a downloaded movie title or returns when opened from that movie", async () => {
  mocks.canGoBack = true;
  mocks.meta = { id: "tt0137523", name: "Fixture film" };
  mocks.goBack.mockClear();
  mocks.openMeta.mockClear();
  mocks.items = [
    { id: "movie1", metaId: "tt0137523", title: "Fixture film", season: null, status: "done", receivedBytes: 42, path: "/fixtures/movie.mkv", startedAt: 1 } as DownloadItem,
  ];
  try {
    await act(async () => root.render(<DownloadsView />));
    const movieBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
      b.textContent?.trim() === "Fixture film",
    )!;
    expect(movieBtn).toBeDefined();
    await click(movieBtn);
    expect(mocks.goBack).toHaveBeenCalledTimes(1);

    mocks.canGoBack = false;
    await act(async () => root.render(<DownloadsView />));
    await click(movieBtn);
    expect(mocks.openMeta).toHaveBeenCalledWith(
      expect.objectContaining({ id: "tt0137523", type: "movie", name: "Fixture film", poster: undefined }),
    );
  } finally {
    mocks.canGoBack = false;
    mocks.meta = null;
  }
});

it("filters episodes with an accent-insensitive title and returns focus on clear", async () => {
  const film = mocks.items[0];
  mocks.items = [film, { ...film, id: "ep", title: "L'Été", metaId: "series", season: 2, episode: 3 }];
  await act(async () => root.render(<DownloadsView />));
  const field = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  const enter = (value: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  enter("ete s2e03");
  expect(host.textContent).toContain("L'Été");
  expect(host.textContent).not.toContain("Fixture film");
  expect(field.hasAttribute("data-local-back")).toBe(true);
  await click(byText("Clear"));
  expect(document.activeElement).toBe(field);
  expect(host.textContent).toContain("Fixture film");
  enter("other name");
  expect(host.textContent).toContain("No matches");
  act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(field.value).toBe("");
  expect(field.hasAttribute("data-local-back")).toBe(false);
});

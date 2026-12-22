import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Meta } from "@/lib/cinemeta";
import { LumaStore } from "./store";
import { lumaStorageKey } from "./storage";

const values = new Map<string, string>();

const movie: Meta = {
  id: "tt0133093",
  type: "movie",
  name: "The Matrix",
  poster: "https://images.example/matrix.jpg",
  addonOrigin: { id: "secret-addon", name: "Private addon", base: "https://private.example" },
};

beforeEach(() => {
  vi.useRealTimers();
  values.clear();
  vi.stubGlobal("localStorage", {
    get length() {
      return values.size;
    },
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    key: (index: number) => [...values.keys()][index] ?? null,
  });
});

describe("LUMA local store", () => {
  it("persists only a sanitized media reference and presentation", () => {
    const store = new LumaStore("alice");
    expect(store.add({ meta: movie }).ok).toBe(true);

    const raw = values.get(lumaStorageKey("alice"));
    expect(raw).toBeTruthy();
    expect(raw).not.toContain("secret-addon");
    expect(raw).not.toContain("private.example");
    expect(JSON.parse(raw!).queue[0]).toMatchObject({
      ref: { kind: "catalog", metaId: "tt0133093", mediaType: "movie" },
      presentation: { title: "The Matrix" },
    });
  });

  it("persists local-library identity without copying the file path", () => {
    values.set("harbor.library.local.v1", JSON.stringify([{
      id: "entry-1",
      path: "/private/media/movie.mkv",
      title: "Local Movie",
      filename: "movie.mkv",
      type: "movie",
      year: null,
      addedAt: 1,
    }]));
    const store = new LumaStore("alice");
    expect(store.add({ meta: { id: "local:entry-1", type: "movie", name: "Local Movie" } }).ok).toBe(true);
    const raw = values.get(lumaStorageKey("alice"))!;
    expect(raw).toContain('"kind":"local-library"');
    expect(raw).toContain('"entryId":"entry-1"');
    expect(raw).not.toContain("/private/media/movie.mkv");
  });

  it("isolates profiles and refuses duplicate or oversized queues", () => {
    const alice = new LumaStore("alice");
    const bob = new LumaStore("bob");
    expect(alice.add({ meta: movie }).ok).toBe(true);
    expect(alice.add({ meta: movie })).toMatchObject({ ok: false, error: { code: "duplicate" } });
    expect(bob.getSnapshot().document.queue).toHaveLength(0);

    for (let i = 0; i < 49; i += 1) {
      alice.add({ meta: { id: `tt${i}`, type: "movie", name: `Movie ${i}` } });
    }
    expect(alice.getSnapshot().document.queue).toHaveLength(50);
    expect(alice.add({ meta: { id: "tt-over", type: "movie", name: "Over" } })).toMatchObject({
      ok: false,
      error: { code: "queue-full" },
    });
  });

  it("keeps an item until playback is acknowledged and blocks shared authorities", () => {
    const store = new LumaStore("alice");
    const added = store.add({ meta: movie });
    expect(added.ok).toBe(true);
    if (!added.ok) return;

    expect(store.beginNext("cast")).toMatchObject({ ok: false, error: { code: "authority-blocked" } });
    expect(store.beginNext("solo")).toMatchObject({ ok: true, value: { id: added.value.id } });
    expect(store.getSnapshot().document.queue).toHaveLength(1);

    store.rejectStart("No source");
    expect(store.getSnapshot().document.queue).toHaveLength(1);
    store.beginNext("solo");
    store.acknowledgeStarted(added.value.id);
    expect(store.getSnapshot().document.queue).toHaveLength(0);
  });

  it("migrates the legacy queue without retaining source-bearing metadata", () => {
    values.set("harbor.queue.v1", JSON.stringify([
      {
        id: "legacy-item",
        meta: movie,
        addedAt: 123,
      },
    ]));
    const store = new LumaStore("alice");
    expect(store.getSnapshot().document.queue).toHaveLength(1);
    const raw = values.get(lumaStorageKey("alice"))!;
    expect(raw).not.toContain("secret-addon");
    expect(raw).not.toContain("private.example");
    expect(store.getSnapshot().document.migration.legacyQueueImported).toBe(true);
  });

  it("imports the unscoped legacy queue into only one profile", () => {
    values.set("harbor.queue.v1", JSON.stringify([{ id: "legacy", meta: movie, addedAt: 123 }]));
    const alice = new LumaStore("alice");
    const bob = new LumaStore("bob");
    expect(alice.getSnapshot().document.queue).toHaveLength(1);
    expect(bob.getSnapshot().document.queue).toHaveLength(0);
    expect(values.get("vayra.luma.legacy-owner.v1")).toBe("alice");
  });

  it("recovers the last good document after corruption", () => {
    const first = new LumaStore("alice");
    first.add({ meta: movie });
    first.add({ meta: { id: "tt2", type: "movie", name: "Second" } });
    values.set(lumaStorageKey("alice"), "{corrupt");

    const recovered = new LumaStore("alice");
    expect(recovered.getSnapshot().persistence).toBe("recovered");
    expect(recovered.getSnapshot().document.queue.map((item) => item.presentation.title)).toEqual(["The Matrix"]);
  });

  it("does not overwrite data from a future schema", () => {
    const key = lumaStorageKey("alice");
    const future = JSON.stringify({ schemaVersion: 99, queue: [{ secret: "keep-me" }] });
    values.set(key, future);
    const store = new LumaStore("alice");

    expect(store.getSnapshot().persistence).toBe("future-schema");
    expect(store.add({ meta: movie })).toMatchObject({ ok: false, error: { code: "future-schema" } });
    expect(values.get(key)).toBe(future);
  });

  it("retains only meaningful, unfinished and recent progress", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-13T10:00:00Z"));
    const store = new LumaStore("alice");

    store.recordProgress({ meta: movie, positionMs: 4_999, durationMs: 360_000 });
    expect(store.getSnapshot().document.resumes).toHaveLength(0);
    store.recordProgress({ meta: movie, positionMs: 120_000, durationMs: 360_000 });
    expect(store.getSnapshot().document.resumes).toHaveLength(1);
    store.recordProgress({ meta: movie, positionMs: 340_000, durationMs: 360_000 });
    expect(store.getSnapshot().document.resumes).toHaveLength(0);
  });

  it("drops finished entries explicitly, replaces earlier episodes of the same series, and clears by metaId", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-13T10:00:00Z"));
    const store = new LumaStore("alice");
    const show: Meta = { id: "tt0944947", type: "series", name: "Game of Thrones" };

    store.recordProgress({ meta: movie, positionMs: 120_000, durationMs: 360_000 });
    expect(store.getSnapshot().document.resumes).toHaveLength(1);
    store.recordProgress({ meta: movie, positionMs: 200_000, durationMs: 360_000, finished: true });
    expect(store.getSnapshot().document.resumes).toHaveLength(0);

    store.recordProgress({ meta: show, episode: { season: 1, episode: 1 }, positionMs: 120_000, durationMs: 1_800_000 });
    store.recordProgress({ meta: show, episode: { season: 1, episode: 2 }, positionMs: 300_000, durationMs: 1_800_000 });
    expect(store.getSnapshot().document.resumes).toHaveLength(1);
    expect(store.getSnapshot().document.resumes[0].ref.episode?.episode).toBe(2);

    store.recordProgress({ meta: show, episode: { season: 1, episode: 2 }, positionMs: 1_700_000, durationMs: 1_800_000, finished: true });
    expect(store.getSnapshot().document.resumes).toHaveLength(0);

    store.recordProgress({ meta: movie, positionMs: 120_000, durationMs: 360_000 });
    expect(store.getSnapshot().document.resumes).toHaveLength(1);
    store.clearResumeForMeta(movie.id);
    expect(store.getSnapshot().document.resumes).toHaveLength(0);
  });

  it("persists the latest progress on a fixed throttle instead of an endless debounce", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const store = new LumaStore("alice");
    store.recordProgress({ meta: movie, positionMs: 60_000, durationMs: 360_000 });
    vi.advanceTimersByTime(2_999);
    store.recordProgress({ meta: movie, positionMs: 90_000, durationMs: 360_000 });
    vi.advanceTimersByTime(1);

    const persisted = JSON.parse(values.get(lumaStorageKey("alice"))!) as { resumes: Array<{ positionMs: number }> };
    expect(persisted.resumes[0]?.positionMs).toBe(90_000);
  });
});

describe("resume points from the paired Mac", () => {
  const now = Date.now();
  const fromMac = (metaId: string, updatedAt: number, positionMs = 600_000) => ({
    ref: { kind: "catalog" as const, metaId, mediaType: "movie" as const },
    presentation: { title: metaId },
    positionMs,
    durationMs: 6_000_000,
    updatedAt,
  });

  it("adds what this phone lacks and keeps its own newer spot", () => {
    const store = new LumaStore("alice");
    store.recordProgress({ meta: movie, positionMs: 300_000, durationMs: 6_000_000, updatedAt: now });
    const result = store.importResumes([
      fromMac("tt0133093", now - 60_000, 900_000),
      fromMac("tt1375666", now - 120_000),
    ]);
    expect(result).toEqual({ ok: true, value: 1 });
    const resumes = store.getSnapshot().document.resumes;
    expect(resumes.map((r) => r.ref.kind === "catalog" && r.ref.metaId)).toEqual(["tt0133093", "tt1375666"]);
    expect(resumes[0].positionMs).toBe(300_000);
  });

  it("takes the Mac's spot when it is the newer one", () => {
    const store = new LumaStore("alice");
    store.recordProgress({ meta: movie, positionMs: 300_000, durationMs: 6_000_000, updatedAt: now - 60_000 });
    expect(store.importResumes([fromMac("tt0133093", now, 900_000)])).toEqual({ ok: true, value: 1 });
    expect(store.getSnapshot().document.resumes).toHaveLength(1);
    expect(store.getSnapshot().document.resumes[0].positionMs).toBe(900_000);
  });

  it("keeps nothing when this phone does not remember activity, or when it is too old", () => {
    const store = new LumaStore("alice");
    expect(store.importResumes([fromMac("tt1375666", now - 200 * 24 * 60 * 60 * 1_000)])).toEqual({ ok: true, value: 0 });
    store.setRememberActivity(false);
    expect(store.importResumes([fromMac("tt1375666", now)])).toEqual({ ok: true, value: 0 });
    expect(store.getSnapshot().document.resumes).toEqual([]);
  });
});

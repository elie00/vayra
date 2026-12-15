import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Addon } from "@/lib/addons";
import type { DebridStore } from "@/lib/debrid/types";

const safeFetchMock = vi.fn();
vi.mock("@/lib/safe-fetch", () => ({
  safeFetch: (...args: unknown[]) => safeFetchMock(...args),
}));

import { clearAddonStreamCache } from "./addons";
import { runPipeline } from "./pipeline";
import { invalidateUserAddonsCache, peekUserAddons, userAddonsCached } from "@/lib/addons";

beforeEach(() => {
  safeFetchMock.mockReset();
  clearAddonStreamCache();
  invalidateUserAddonsCache();
});

describe("stream pipeline & addon cache performance", () => {
  it("runs debrid listLibrary in parallel with addon stream fetch and calls listLibrary once", async () => {
    const events: string[] = [];
    let releaseLibrary!: () => void;
    const libraryGate = new Promise<void>((resolve) => {
      releaseLibrary = resolve;
    });

    const hash = "a".repeat(40);
    const listLibrary = vi.fn(async () => {
      events.push("library:start");
      await libraryGate;
      events.push("library:end");
      return {
        ok: true as const,
        data: [{ id: "1", slug: "rd" as const, name: "Example.Movie.2020.1080p.WEB-DL.mkv", hash }],
      };
    });

    const debrid: DebridStore = {
      slug: "rd",
      name: "Real-Debrid",
      account: vi.fn(),
      cacheCheck: vi.fn(async () => ({ ok: true as const, data: { [hash]: true } })),
      listLibrary,
      playableUrl: vi.fn(),
    };

    safeFetchMock.mockImplementation(async () => {
      events.push("addon:fetch");
      releaseLibrary();
      return new Response(
        JSON.stringify({
          streams: [
            {
              title: "Example.Movie.2020.1080p.WEB-DL.DDP5.1.x264-GRP",
              infoHash: hash,
              behaviorHints: { filename: "Example.Movie.2020.1080p.WEB-DL.mkv", videoSize: 3 * 1024 ** 3 },
            },
          ],
        }),
      );
    });

    const addon: Addon = {
      transportUrl: "https://fast.addon.test/manifest.json",
      manifest: {
        id: "fast.addon",
        name: "Fast Addon",
        resources: ["stream"],
        types: ["movie"],
        idPrefixes: ["tt"],
      },
    };

    const ac = new AbortController();
    const res = await runPipeline(
      {
        request: { type: "movie", ids: ["tt1234567"] },
        query: { type: "movie", imdbId: "tt1234567", title: "Example Movie", year: 2020 },
        addons: [addon],
        debrids: [debrid],
        trust: { kind: "movie", expectedTitle: "Example Movie", expectedYear: 2020 },
        score: { activeDebrids: ["rd"], mediaKind: "movie" },
      },
      ac.signal,
    );

    // Addon fetch must begin BEFORE libraryGate is released (proving concurrency).
    expect(events.indexOf("addon:fetch")).toBeLessThan(events.indexOf("library:end"));
    // listLibrary is fetched ONCE and reused for cross-checking cached hashes.
    expect(listLibrary).toHaveBeenCalledTimes(1);
    expect(res.picker.all.length).toBeGreaterThan(0);
    expect(res.picker.all[0].inLibrary.rd).toBe(true);
  });

  it("caches and deduplicates userAddonsCached lookups", async () => {
    safeFetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          result: {
            addons: [{ transportUrl: "https://a.test/manifest.json", manifest: { id: "a", name: "A" } }],
          },
        }),
      ),
    );
    const [first, second] = await Promise.all([
      userAddonsCached("key-1"),
      userAddonsCached("key-1"),
    ]);
    expect(safeFetchMock).toHaveBeenCalledTimes(1);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(peekUserAddons("key-1")).toHaveLength(1);
  });
});

describe("source completion order", () => {
  const input = (store: DebridStore) => ({
    request: { type: "movie", ids: ["tt1234567"] },
    query: { type: "movie" as const, imdbId: "tt1234567", title: "Example Movie", year: 2020 },
    score: { activeDebrids: ["rd" as const], mediaKind: "movie" as const },
    addons: ["Fast", "Comet"].map(name => ({
      transportUrl: "https://" + name.toLowerCase() + ".invalid/manifest.json",
      manifest: { id: name, name, resources: ["stream"], types: ["movie"], idPrefixes: ["tt"] },
    })),
    debrids: [store],
  });
  const debrid = (): DebridStore => ({
    name: "Fixture", slug: "rd", account: vi.fn(), playableUrl: vi.fn(),
    cacheCheck: vi.fn(async () => ({ ok: true as const, data: {} })),
    listLibrary: vi.fn(async () => ({ ok: true as const, data: [] })),
  });

  it("delivers the complete set if the second source beats the shared library", async () => {
    const store = debrid();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    store.listLibrary = async () => { await gate; return { ok: true, data: [] }; };
    safeFetchMock.mockImplementation(async (url: string) => {
      const slow = url.includes("comet");
      if (slow) await new Promise(resolve => setTimeout(resolve, 10));
      return Response.json({ streams: [{ title: "Example.Movie.2020.1080p.mkv", infoHash: (slow ? "b" : "a").repeat(40) }] });
    });
    const clock = vi.spyOn(performance, "now").mockReturnValue(2000);
    try {
      const sizes: number[] = [];
      const result = runPipeline(input(store), new AbortController().signal, r => sizes.push(r.raw.addon.length));
      await new Promise(resolve => setTimeout(resolve, 45));
      release();
      expect((await result).raw.addon).toHaveLength(2);
      expect(sizes.at(-1)).toBe(2);
    } finally { release(); clock.mockRestore(); }
  });

  it("shows a first result at 20 ms and checks availability while the library is pending", async () => {
    vi.useFakeTimers();
    try {
      const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      const hash = "a".repeat(40);
      safeFetchMock.mockImplementation(async () => {
        await wait(20);
        return Response.json({ streams: [{ title: "Example.Movie.2020.1080p.mkv", infoHash: hash }] });
      });
      const store = debrid();
      store.listLibrary = async () => { await wait(800); return { ok: true, data: [] }; };
      store.cacheCheck = vi.fn(async () => {
        await wait(600);
        return { ok: true as const, data: { [hash]: true } };
      });
      const params = input(store);
      params.addons = params.addons.slice(0, 1);
      const preview = vi.fn();
      const completed = vi.fn();
      const pipeline = runPipeline(params, new AbortController().signal, preview);
      void pipeline.then(completed);
      await vi.advanceTimersByTimeAsync(20);
      expect(preview.mock.calls[0][0].picker.all).toHaveLength(1);
      expect(store.cacheCheck).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(779);
      expect(completed).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(completed).toHaveBeenCalledOnce();
      expect((await pipeline).picker.all[0].cached.rd).toBe(true);
      expect(preview.mock.calls[0][0].picker.all[0].cached.rd).not.toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it.each([true, false])("marks the fast result incomplete until slow addons settle (new streams %s)", async (extra) => {
    let release!: () => void;
    const slow = new Promise<void>((done) => { release = done; });
    const store = debrid();
    safeFetchMock.mockImplementation(async (url: string) => {
      const late = url.includes("comet");
      if (late) await slow;
      return Response.json({
        streams: late && !extra ? [] : [{
          title: "Example.Movie.2020.1080p.mkv", infoHash: (late ? "b" : "a").repeat(40),
        }],
      });
    });
    let finish!: (n: number) => void;
    const count = new Promise<number>((resolve) => { finish = resolve; });
    const fast = await runPipeline(input(store), new AbortController().signal, (result) => {
      if (result.complete) finish(result.picker.all.length);
    });
    expect(fast.complete).toBe(false);
    expect(fast.picker.all).toHaveLength(1);
    release();
    expect(await count).toBe(extra ? 2 : 1);
    expect(vi.mocked(store.cacheCheck).mock.calls.map(([hashes]) => hashes)).toEqual(
      extra ? [["a".repeat(40)], ["b".repeat(40)]] : [["a".repeat(40)]],
    );
  });

  it("cancels the pending preview and library deadline on navigation", async () => {
    vi.useFakeTimers();
    try {
      const store = debrid();
      store.listLibrary = () => new Promise(() => {});
      safeFetchMock.mockImplementation(async (url: string) => {
        const late = url.includes("comet");
        if (late) await new Promise((resolve) => setTimeout(resolve, 50));
        return Response.json({ streams: [{ title: "Example.Movie.2020.1080p.mkv", infoHash: (late ? "b" : "a").repeat(40) }] });
      });
      const preview = vi.fn();
      const controller = new AbortController();
      const result = runPipeline(input(store), controller.signal, preview);
      await vi.advanceTimersByTimeAsync(60);
      expect(preview).toHaveBeenCalledOnce();
      controller.abort();
      await expect(result).rejects.toMatchObject({ name: "AbortError" });
      expect(vi.getTimerCount()).toBe(0);
      expect(preview).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it("does not wait for the timeout after an immediate cache rejection", async () => {
    vi.useFakeTimers();
    try {
      const store = debrid();
      store.cacheCheck = vi.fn().mockRejectedValue(new Error("offline"));
      safeFetchMock.mockImplementation(async () => Response.json({ streams: [{ title: "Example.Movie.2020.1080p.mkv", infoHash: "a".repeat(40) }] }));
      const params = input(store);
      params.addons = params.addons.slice(0, 1);
      const done = vi.fn();
      const result = runPipeline(params, new AbortController().signal).then(done);
      await vi.advanceTimersByTimeAsync(7999);
      expect(store.cacheCheck).toHaveBeenCalledOnce();
      expect(done).toHaveBeenCalledOnce();
      await result;
    } finally { vi.useRealTimers(); }
  });
});

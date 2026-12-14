// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearJikanCacheForTest,
  jikanAiringNow,
  metasFromJikan,
  peekJikanAiringNow,
  throttledJikanFetch,
} from "./jikan";

describe("jikan cache & priority scheduler", () => {
  beforeEach(() => {
    localStorage.clear();
    clearJikanCacheForTest();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    clearJikanCacheForTest();
  });

  it("metasFromJikan maps synchronously with zero ARM network calls", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    localStorage.setItem(
      "harbor.armcache",
      JSON.stringify({
        101: { kitsu: 505, t: Date.now() },
        102: { neg: true, t: Date.now() },
      }),
    );

    const metas = metasFromJikan([
      { mal_id: 101, title: "Show One", year: 2024, score: 8.4 },
      { mal_id: 102, title: "Show Two", year: 2025, score: 7.9 },
      { mal_id: 103, title: "Show Three", year: 2026, score: 8.1 },
    ]);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(metas.map((m) => m.id)).toEqual(["kitsu:505", "mal:102", "mal:103"]);
  });

  it("populates persistent cache and returns fresh entry synchronously via peekJikanAiringNow", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ mal_id: 1, title_english: "Cowboy Bebop", year: 1998, score: 8.7 }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    expect(peekJikanAiringNow(1)).toBeNull();
    const list = await jikanAiringNow(1);
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe("Cowboy Bebop");

    const peek = peekJikanAiringNow(1);
    expect(peek).not.toBeNull();
    expect(peek?.fresh).toBe(true);
    expect(peek?.metas[0]?.id).toBe("mal:1");
  });

  it("drains high-priority Jikan requests before queued low-priority requests", async () => {
    const order: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      order.push(String(input));
      return new Response("{}", { status: 200 });
    });

    const ac = new AbortController();
    // Slot 0 starts immediately (low-0), so low-queued and high-priority wait for slot 1.
    const p0 = throttledJikanFetch("https://api.jikan.moe/v4/low-0", ac.signal, "low");
    const p1 = throttledJikanFetch("https://api.jikan.moe/v4/low-1", ac.signal, "low");
    const p2 = throttledJikanFetch("https://api.jikan.moe/v4/high-1", ac.signal, "high");

    await Promise.all([p0, p1, p2]);
    expect(order).toEqual([
      "https://api.jikan.moe/v4/low-0",
      "https://api.jikan.moe/v4/high-1",
      "https://api.jikan.moe/v4/low-1",
    ]);
  });

  it("does not abort a queued request while waiting in the throttle queue when timeoutMs is provided", async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}", { status: 200 }));
      const ac0 = new AbortController();
      const ac1 = new AbortController();
      const ac2 = new AbortController();

      // Queue 3 requests: req 2 waits ~700ms in queue (longer than a 200ms network timeout).
      const p0 = throttledJikanFetch("https://api.jikan.moe/v4/q0", ac0.signal, "high", 200);
      const p1 = throttledJikanFetch("https://api.jikan.moe/v4/q1", ac1.signal, "high", 200);
      const p2 = throttledJikanFetch("https://api.jikan.moe/v4/q2", ac2.signal, "high", 200);

      await vi.advanceTimersByTimeAsync(1000);
      const [r0, r1, r2] = await Promise.all([p0, p1, p2]);
      expect(r0.status).toBe(200);
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  safeFetch: vi.fn(),
  aniZipByMal: vi.fn(),
  aniZipByAnilist: vi.fn(),
  aniZipByAnidb: vi.fn(),
}));

vi.mock("@/lib/safe-fetch", () => ({
  safeFetch: mocks.safeFetch,
}));

vi.mock("@/lib/providers/anizip", () => ({
  aniZipByAnidb: mocks.aniZipByAnidb,
  aniZipByAnilist: mocks.aniZipByAnilist,
  aniZipByImdb: vi.fn(async () => null),
  aniZipByKitsu: vi.fn(async () => null),
  aniZipByMal: mocks.aniZipByMal,
  aniZipByTmdbTv: vi.fn(async () => null),
}));

import { externalToKitsu } from "./anime-mapping";

describe("externalToKitsu", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    mocks.aniZipByMal.mockResolvedValue(null);
    mocks.aniZipByAnilist.mockResolvedValue(null);
    mocks.aniZipByAnidb.mockResolvedValue(null);
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("normalizes 'mal' to 'myanimelist' when querying ARM", async () => {
    mocks.safeFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ kitsu: 3936 }), { status: 200 }),
    );

    const kitsu = await externalToKitsu("mal", 5114);
    expect(kitsu).toBe(3936);
    expect(mocks.safeFetch).toHaveBeenCalledTimes(1);
    expect(String(mocks.safeFetch.mock.calls[0][0])).toContain("source=myanimelist&id=5114");
    const cached = JSON.parse(localStorage.getItem("harbor.extkitsucache") ?? "{}") as Record<
      string,
      { kitsu: number | null }
    >;
    expect(cached["myanimelist:5114"]?.kitsu).toBe(3936);
  });

  it("falls back to AniZip when ARM fails or lacks kitsu", async () => {
    mocks.safeFetch.mockResolvedValueOnce(new Response("error", { status: 502 }));
    mocks.aniZipByMal.mockResolvedValueOnce({ mappings: { kitsu_id: 4674 } });

    const fromMal = await externalToKitsu("mal", 9999);
    expect(fromMal).toBe(4674);
    expect(mocks.aniZipByMal).toHaveBeenCalledWith(9999);

    mocks.safeFetch.mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 }));
    mocks.aniZipByAnilist.mockResolvedValueOnce({ mappings: { kitsu_id: 8123 } });

    const fromAnilist = await externalToKitsu("anilist", 12345);
    expect(fromAnilist).toBe(8123);
    expect(mocks.aniZipByAnilist).toHaveBeenCalledWith(12345);
  });

  it("does not cache null results and ignores previously cached null entries", async () => {
    localStorage.setItem(
      "harbor.extkitsucache",
      JSON.stringify({
        "myanimelist:777": { kitsu: null, t: Date.now() },
      }),
    );

    mocks.safeFetch.mockResolvedValueOnce(new Response("not found", { status: 404 }));
    const missed = await externalToKitsu("mal", 777);
    expect(missed).toBeNull();
    expect(mocks.safeFetch).toHaveBeenCalledTimes(1);
    const afterMiss = JSON.parse(localStorage.getItem("harbor.extkitsucache") ?? "{}") as Record<
      string,
      { kitsu: number | null }
    >;
    expect(afterMiss["myanimelist:777"]?.kitsu).toBeNull();

    mocks.safeFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ kitsu: 9001 }), { status: 200 }),
    );
    const recovered = await externalToKitsu("mal", 777);
    expect(recovered).toBe(9001);
    const afterHit = JSON.parse(localStorage.getItem("harbor.extkitsucache") ?? "{}") as Record<
      string,
      { kitsu: number | null }
    >;
    expect(afterHit["myanimelist:777"]?.kitsu).toBe(9001);
  });
});

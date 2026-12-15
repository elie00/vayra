import { expect, it, vi } from "vitest";
import { safeFetch } from "@/lib/safe-fetch";
import { aniZipByMal } from "./anizip";

vi.mock("@/lib/safe-fetch", () => ({ safeFetch: vi.fn() }));

it("shares an active request, retries transient failures and caches successful mappings", async () => {
  vi.useFakeTimers();
  try {
    const data = { mappings: { kitsu_id: 1234 } };
    vi.mocked(safeFetch).mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(Response.json(data));
    expect(await Promise.all([aniZipByMal(123), aniZipByMal(123)])).toEqual([null, null]);
    expect(safeFetch).toHaveBeenCalledOnce();
    const retry = aniZipByMal(123);
    await vi.advanceTimersByTimeAsync(200);
    expect(await retry).toEqual(data);
    expect(await aniZipByMal(123)).toEqual(data);
    expect(safeFetch).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});

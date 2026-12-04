import { beforeEach, describe, expect, it, vi } from "vitest";

const safeFetchMock = vi.fn();

vi.mock("@/lib/safe-fetch", () => ({
  safeFetch: (...args: unknown[]) => safeFetchMock(...args),
}));

vi.mock("@/lib/cinemeta", () => ({
  topMovies: vi.fn().mockResolvedValue([]),
  topSeries: vi.fn().mockResolvedValue([]),
}));

beforeEach(() => {
  safeFetchMock.mockReset();
  vi.resetModules();
});

describe("cinemetaDetails", () => {
  it("does not poison cache on network failure so immediate retry succeeds", async () => {
    safeFetchMock
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ meta: { id: "tt0133093", name: "The Matrix", year: 1999 } }),
      });

    const { cinemetaDetails } = await import("./cinemeta-details");
    const first = await cinemetaDetails({ id: "tt0133093", type: "movie", name: "The Matrix" });
    expect(first).toBeNull();

    const second = await cinemetaDetails({ id: "tt0133093", type: "movie", name: "The Matrix" });
    expect(second?.title).toBe("The Matrix");
    expect(safeFetchMock).toHaveBeenCalledTimes(2);
  });
});

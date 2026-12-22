// @vitest-environment jsdom
import { expect, it } from "vitest";
import { lumaStore } from "@/lib/luma/store";
import { readResumeEntry, saveResumeMs } from "@/lib/resume";
import { importConnectHistory, type ConnectResume } from "./history";

it("delivers S1E1 to both rail and player, resists late packets and respects privacy", () => {
  const spot: ConnectResume = { metaId: "tt0141842", title: "Test", mediaType: "series", season: 1, episode: 1,
    positionMs: 1_394_000, durationMs: 3_600_000, updatedAt: Date.now() - 5000 };
  const store = lumaStore();
  expect(importConnectHistory([spot])).toBe(1);
  expect(readResumeEntry(spot.metaId, 1, 1)).toMatchObject({ ms: 1_394_000, t: spot.updatedAt });
  expect(store.getSnapshot().document.resumes[0].positionMs).toBe(1_394_000);
  expect(importConnectHistory([spot])).toBe(0);
  saveResumeMs(spot.metaId, 90_000, 1, 1);
  expect(importConnectHistory([{ ...spot, updatedAt: spot.updatedAt + 1 }])).toBe(0);
  expect(readResumeEntry(spot.metaId, 1, 1)?.ms).toBe(90_000);
  expect(importConnectHistory([{ ...spot, episode: 2, updatedAt: spot.updatedAt + 2 }])).toBe(1);
  expect(store.getSnapshot().document.resumes).toHaveLength(1);
  store.setRememberActivity(false);
  expect(importConnectHistory([{ ...spot, episode: 3, updatedAt: Date.now() }])).toBe(0);
  expect(readResumeEntry(spot.metaId, 1, 3)).toBeNull();
});

it("never puts a direct stream URL into paired device history", async () => {
  const { connectResumes } = await import("./history");
  const entry = { id: "local", ref: { kind: "catalog" as const, mediaType: "movie" as const, metaId: "url:https://example.invalid/video" },
    presentation: { title: "Test" }, positionMs: 12000, durationMs: 600000, updatedAt: Date.now() };
  expect(connectResumes([{ kind: "local", entry, at: entry.updatedAt }])).toEqual([]);
});

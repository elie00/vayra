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

it("removes finished episodes on reconnection without reviving an older progress packet", async () => {
  const { connectResumes } = await import("./history");
  const { manualWatchedState } = await import("@/lib/manual-watched");
  const store = lumaStore();
  store.setRememberActivity(true);
  const r: ConnectResume = { metaId: "tt23456", title: "Test", season: 1, episode: 1,
    mediaType: "series", positionMs: 1_394_000, durationMs: 3_600_000, updatedAt: Date.now() - 6000 };
  expect(importConnectHistory([r])).toBe(1);
  expect(importConnectHistory([{ ...r, positionMs: r.durationMs, updatedAt: r.updatedAt + 1000 }])).toBe(1);
  expect(store.getSnapshot().document.resumes).toHaveLength(0);
  expect(readResumeEntry(r.metaId, 1, 1)).toBeNull();
  expect(manualWatchedState(r.metaId, 1, 1)).toBe(true);
  expect(connectResumes([], store.getSnapshot().document.completed)[0].positionMs).toBe(r.durationMs);
  expect(importConnectHistory([r])).toBe(0);
  store.setRememberActivity(false);
  expect(store.getSnapshot().document.completed).toEqual([]);
});

// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearOutbox,
  enqueueStremioOutbox,
  flushStremioOutbox,
  listOutboxEntries,
  outboxSize,
} from "./outbox";
import { importConnectHistory } from "@/lib/connect/history";
import { lumaStore } from "@/lib/luma";
import { emptySnapshot } from "@/lib/player/bridge";
import {
  recordExplicitSeek,
  resetExplicitSeek,
  setPlaybackClock,
} from "@/lib/player/playback-clock";
import { readResumeEntry } from "@/lib/resume";
import type { LibraryItem } from "@/lib/stremio";
import type { PlayerSrc } from "@/lib/view";
import { useStremioSync } from "@/views/player/hooks/use-stremio-sync";

const mocks = vi.hoisted(() => ({
  libraryPut: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  libraryGetOne: vi.fn<(...args: unknown[]) => Promise<LibraryItem | null>>(async () => null),
}));

vi.mock("@/lib/stremio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/stremio")>();
  return {
    ...actual,
    libraryPut: (...args: unknown[]) => mocks.libraryPut(...args),
    libraryGetOne: (...args: unknown[]) => mocks.libraryGetOne(...args),
  };
});

vi.mock("@/lib/profiles", () => ({
  useProfiles: () => ({ activeProfile: { id: "primary" } }),
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.libraryPut.mockReset();
  mocks.libraryPut.mockResolvedValue(undefined);
  mocks.libraryGetOne.mockReset();
  mocks.libraryGetOne.mockResolvedValue(null);
  localStorage.clear();
  clearOutbox();
  resetExplicitSeek();
  setPlaybackClock(0, 0);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  setPlaybackClock(0, 0);
  resetExplicitSeek();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("P0-C1: Scenario B sync conflict resolution, offline outbox, and LUMA tombstones", () => {
  const src: PlayerSrc = {
    meta: { id: "tt0141842", type: "series", name: "The Sopranos" },
    episode: { season: 1, episode: 1 },
    title: "The Sopranos",
    url: "https://example.invalid/sopranos-s1e1.mp4",
  };

  it("Scenario B: closing Mac at 23m never clobbers Phone 35m, while intentional rewind to 18m->19m supersedes 35m", async () => {
    const startNow = Date.now();
    const phoneMtime = new Date(startNow + 5_000).toISOString();
    const phoneRemote: LibraryItem = {
      _id: "tt0141842",
      type: "series",
      name: "The Sopranos",
      removed: false,
      temp: false,
      _ctime: new Date(startNow - 60_000).toISOString(),
      _mtime: phoneMtime,
      state: {
        season: 1,
        episode: 1,
        video_id: "tt0141842:1:1",
        timeOffset: 35 * 60 * 1000, // 35 min
        duration: 60 * 60 * 1000,
        lastWatched: phoneMtime,
      },
    };
    mocks.libraryGetOne.mockResolvedValue(phoneRemote);

    function SyncProbe({ status }: { status: "loading" | "playing" | "paused" }) {
      useStremioSync({
        src,
        snap: { ...emptySnapshot, status, durationSec: 3600, positionSec: 23 * 60 },
        authKey: "auth-1",
        resolvedImdbId: "tt0141842",
        resolvedImdbVerified: true,
        resolutionSettled: true,
      });
      return null;
    }

    await act(async () => root.render(createElement(SyncProbe, { status: "loading" })));
    await flush();
    setPlaybackClock(23 * 60, 24 * 60);

    // Pause on Mac at 23m while Phone already moved to 35m -> must NOT overwrite 35m
    mocks.libraryPut.mockClear();
    await act(async () => root.render(createElement(SyncProbe, { status: "paused" })));
    await flush();
    expect(mocks.libraryPut).not.toHaveBeenCalled();

    // Closing Mac (pagehide -> writeFlushFast) at 23m must ALSO refuse to overwrite Phone's 35m
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
    });
    await flush();
    expect(mocks.libraryPut).not.toHaveBeenCalled();

    // Now user intentionally rewinds to 18m and watches to 19m (explicit seek after phoneMtime)
    recordExplicitSeek(18 * 60, Date.parse(phoneMtime) + 1_000);
    setPlaybackClock(19 * 60, 20 * 60);
    await act(async () => root.render(createElement(SyncProbe, { status: "playing" })));
    await act(async () => root.render(createElement(SyncProbe, { status: "paused" })));
    await flush();

    expect(mocks.libraryPut).toHaveBeenCalledTimes(1);
    const written = mocks.libraryPut.mock.calls[0][1] as LibraryItem;
    expect(written.state?.timeOffset).toBe(19 * 60 * 1000);
  });

  it("queues failed/offline Stremio writes in persistent outbox without storing authKey and reconciles on reconnect", async () => {
    mocks.libraryPut.mockRejectedValueOnce(new Error("offline"));

    function SyncProbe({ status }: { status: "loading" | "paused" }) {
      useStremioSync({
        src,
        snap: { ...emptySnapshot, status, durationSec: 3600, positionSec: 1200 },
        authKey: "secret-auth-key-never-stored",
        resolvedImdbId: "tt0141842",
        resolvedImdbVerified: true,
        resolutionSettled: true,
      });
      return null;
    }

    await act(async () => root.render(createElement(SyncProbe, { status: "loading" })));
    await flush();
    setPlaybackClock(1200, 1260);
    await act(async () => root.render(createElement(SyncProbe, { status: "paused" })));
    await flush();

    expect(outboxSize()).toBe(1);
    // Verify authKey is NEVER persisted in localStorage
    const allRaw = Object.keys(localStorage)
      .map((k) => localStorage.getItem(k) ?? "")
      .join("\n");
    expect(allRaw).not.toContain("secret-auth-key-never-stored");

    // Reconnect: flush replays queued item cleanly
    mocks.libraryPut.mockReset();
    mocks.libraryPut.mockResolvedValue(undefined);
    mocks.libraryGetOne.mockResolvedValue(null);
    const res = await flushStremioOutbox("secret-auth-key-never-stored");
    expect(res).toEqual({ flushed: 1, droppedStale: 0, remaining: 0 });
    expect(mocks.libraryPut).toHaveBeenCalledTimes(1);
    expect(outboxSize()).toBe(0);

    // Stale offline entry is dropped if another device progressed further while offline
    const staleAt = Date.now() - 120_000;
    enqueueStremioOutbox(
      {
        _id: "tt0141842",
        type: "series",
        name: "The Sopranos",
        removed: false,
        temp: false,
        _ctime: "",
        _mtime: new Date(staleAt).toISOString(),
        state: {
          season: 1,
          episode: 1,
          video_id: "tt0141842:1:1",
          timeOffset: 10 * 60 * 1000,
          duration: 60 * 60 * 1000,
        },
      },
      { updatedAt: staleAt },
    );
    expect(listOutboxEntries()).toHaveLength(1);
    mocks.libraryPut.mockClear();
    mocks.libraryGetOne.mockResolvedValue({
      _id: "tt0141842",
      type: "series",
      name: "The Sopranos",
      removed: false,
      temp: false,
      _ctime: "",
      _mtime: new Date(staleAt + 60_000).toISOString(),
      state: {
        season: 1,
        episode: 1,
        video_id: "tt0141842:1:1",
        timeOffset: 40 * 60 * 1000,
        duration: 60 * 60 * 1000,
        lastWatched: new Date(staleAt + 60_000).toISOString(),
      },
    });
    const staleRes = await flushStremioOutbox("secret-auth-key-never-stored");
    expect(staleRes).toEqual({ flushed: 0, droppedStale: 1, remaining: 0 });
    expect(mocks.libraryPut).not.toHaveBeenCalled();
  });

  it("LUMA tombstones block resurrection from paired Connect/importResumes and detect concurrent multi-device conflicts", () => {
    const store = lumaStore();
    const meta = { id: "tt0903747", type: "series" as const, name: "Breaking Bad" };
    const now = Date.now();

    // Record progress on Mac, then explicitly clear it (writes tombstone)
    store.recordProgress({
      meta,
      episode: { season: 1, episode: 1 },
      positionMs: 23 * 60 * 1000,
      durationMs: 60 * 60 * 1000,
      updatedAt: now - 10_000,
      deviceId: "mac-1",
    });
    store.clearResumeForMeta(meta.id);
    expect(
      store.getSnapshot().document.resumes.some((r) => r.ref.kind === "catalog" && r.ref.metaId === meta.id),
    ).toBe(false);

    // Paired phone sends older snapshot -> MUST NOT resurrect via importResumes OR importConnectHistory
    const imported = importConnectHistory([
      {
        metaId: meta.id,
        mediaType: "series",
        season: 1,
        episode: 1,
        title: meta.name,
        positionMs: 23 * 60 * 1000,
        durationMs: 60 * 60 * 1000,
        updatedAt: now - 5_000,
      },
    ]);
    expect(imported).toBe(0);
    expect(readResumeEntry(meta.id, 1, 1)).toBeNull();
    expect(
      store.getSnapshot().document.resumes.some((r) => r.ref.kind === "catalog" && r.ref.metaId === meta.id),
    ).toBe(false);

    // Fresh playback after deletion clears the tombstone
    const freshAt = Date.now() + 2_000;
    store.recordProgress({
      meta,
      episode: { season: 1, episode: 1 },
      positionMs: 23 * 60 * 1000,
      durationMs: 60 * 60 * 1000,
      updatedAt: freshAt,
      deviceId: "mac-1",
    });
    expect(store.isTombstoned(`catalog:${meta.id}`, freshAt)).toBe(false);

    // Concurrent independent offline progress from a second device flags a resolvable sync conflict
    store.importResumes([
      {
        ref: { kind: "catalog", metaId: meta.id, mediaType: "series", episode: { season: 1, episode: 1 } },
        presentation: { title: meta.name },
        positionMs: 35 * 60 * 1000,
        durationMs: 60 * 60 * 1000,
        updatedAt: freshAt + 5_000,
        deviceId: "phone-2",
        intent: "tick",
      },
    ]);
    const conflicts = store.getSnapshot().conflicts ?? [];
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].local.positionMs).toBe(23 * 60 * 1000);
    expect(conflicts[0].remote.positionMs).toBe(35 * 60 * 1000);

    // User resolves conflict choosing local (23m)
    store.resolveSyncConflict(`catalog:${meta.id}`, "local");
    expect(store.getSnapshot().conflicts ?? []).toHaveLength(0);
    const winner = store
      .getSnapshot()
      .document.resumes.find((r) => r.ref.kind === "catalog" && r.ref.metaId === meta.id);
    expect(winner?.positionMs).toBe(23 * 60 * 1000);
    expect(winner?.intent).toBe("manual");
  });
});

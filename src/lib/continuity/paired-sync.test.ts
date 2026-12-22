// @vitest-environment jsdom
import { beforeEach, it, expect, vi } from "vitest";
import { connectHistory, connectResumes, importConnectHistory } from "@/lib/connect/history";
import { disposeLumaStore, lumaStore } from "@/lib/luma/store";
import { readResumeEntry } from "@/lib/resume";
import {
  enqueueStremioOutbox,
  flushStremioOutbox,
  listOutboxEntries,
} from "./outbox";
import {
  isStartedPlayback,
  isCompletedPlayback,
  evaluateContinuity,
} from "./state";

import type { LibraryItem } from "@/lib/stremio";

const mocks = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("@/lib/stremio", async (orig) => ({
  ...(await orig<typeof import("@/lib/stremio")>()),
  libraryGetOne: mocks.get,
  libraryPut: mocks.put,
}));
const meta = { id: "tt0141842", type: "series" as const, name: "Les Soprano" };
const episode = { season: 1, episode: 1 };
const base = {
  metaId: meta.id,
  mediaType: meta.type,
  title: meta.name,
  ...episode,
  durationMs: 3_600_000,
};
function item(ep: number, when: number, position: number): LibraryItem {
  const date = new Date(when).toISOString();
  return {
    _id: meta.id,
    type: meta.type,
    name: meta.name,
    _ctime: date,
    _mtime: date,
    temp: false,
    removed: false,
    state: {
      season: 1,
      episode: ep,
      video_id: meta.id + ":1:" + ep,
      lastWatched: date,
      timeOffset: position,
      duration: 3_600_000,
    },
  };
}
beforeEach(() => {
  localStorage.clear();
  disposeLumaStore("default");
  disposeLumaStore("phone");
  mocks.get.mockReset().mockResolvedValue(null);
  mocks.put.mockReset().mockResolvedValue(undefined);
});
it("témoin — la reprise simple transfère S1E1 à 23 min 14 s", () => {
  expect(
    importConnectHistory([
      { ...base, positionMs: 1_394_000, updatedAt: Date.now() },
    ]),
  ).toBe(1);
  expect(readResumeEntry(meta.id, 1, 1)?.ms).toBe(1_394_000);
});
it("témoin — 52 min 12 sur 60 reste disponible à la reprise", () => {
  expect(
    evaluateContinuity({ positionMs: 3_132_000, durationMs: 3_600_000 }),
  ).toMatchObject({
    watched: true,
    completed: false,
    inProgress: true,
    resumeMs: 3_132_000,
  });
});
it("deux avancées concurrentes sans geste explicite doivent produire un choix via Connect", () => {
  const t = Date.now() - 3000;
  const shared = {
    meta,
    episode,
    durationMs: 3_600_000,
    finished: false,
    intent: "tick" as const,
  };
  lumaStore().recordProgress({
    ...shared,
    updatedAt: t,
    positionMs: 1_394_000,
    deviceId: "mac",
  });
  lumaStore("phone").recordProgress({
    ...shared,
    updatedAt: t + 2000,
    positionMs: 900_000,
    deviceId: "phone",
  });
  const entry = lumaStore("phone").getSnapshot().document.resumes[0];
  expect(entry.deviceId).toBe("phone");
  expect(lumaStore().getSnapshot().document.resumes[0].deviceId).toBe("mac");
  const payload = connectResumes([
    { kind: "local", entry, at: entry.updatedAt },
  ]);
  expect(importConnectHistory(payload)).toBe(1);
  const state = lumaStore().getSnapshot();
  expect({
    choices: state.conflicts?.length ?? 0,
    position: readResumeEntry(meta.id, 1, 1)?.ms,
  }).toMatchObject({ choices: 1 });
  expect(state.document.resumes[0].positionMs).toBe(1_394_000);
  expect(readResumeEntry(meta.id, 1, 1)?.ms).not.toBe(900_000);
});
it("retour réseau — ne pas réexpédier E1 après un E2 plus récent", async () => {
  const now = Date.now();
  enqueueStremioOutbox(item(1, now - 8000, 1_394_000), {
    updatedAt: now - 8000,
  });
  mocks.get.mockResolvedValue(item(2, now, 120_000));
  await flushStremioOutbox("test");
  expect(mocks.put.mock.calls.map(([, i]) => i.state.video_id)).toEqual([]);
});
it("retour réseau — ne pas écraser un retour en arrière distant plus récent", async () => {
  const now = Date.now();
  enqueueStremioOutbox(item(1, now - 8000, 1_394_000), {
    updatedAt: now - 8000,
  });
  mocks.get.mockResolvedValue(item(1, now, 900_000));
  await flushStremioOutbox("test");
  expect(mocks.put.mock.calls.map(([, i]) => i.state.timeOffset)).toEqual([]);
});
it("retour réseau — conserver un ajout durant un envoi", async () => {
  const t = Date.now() - 4000;
  enqueueStremioOutbox(item(1, t, 1_394_000), { updatedAt: t });
  mocks.put.mockImplementationOnce(async () => {
    enqueueStremioOutbox(item(2, t + 3000, 120_000), { updatedAt: t + 3000 });
    expect(listOutboxEntries()[0].item.state?.episode).toBe(2);
  });
  const result = await flushStremioOutbox("test");
  expect(result.flushed).toBe(1);
  expect(listOutboxEntries().map((e) => e.item.state?.episode)).toEqual([2]);
});
it("à 7 secondes, le seuil de début doit aussi valoir à l'import", () => {
  expect(isStartedPlayback(7000, base.durationMs)).toBe(false);
  expect(
    importConnectHistory([
      { ...base, positionMs: 7000, updatedAt: Date.now() },
    ]),
  ).toBe(0);
});
it("à 25 secondes de la fin d'un épisode court, LUMA et la reprise doivent concorder", () => {
  expect(isCompletedPlayback(155000, 180000)).toBe(true);
  expect(
    importConnectHistory([
      {
        ...base,
        positionMs: 155000,
        durationMs: 180000,
        updatedAt: Date.now(),
      },
    ]),
  ).toBe(1);
  expect(lumaStore().getSnapshot().document.completed?.length).toBe(1);
  expect(readResumeEntry(meta.id, 1, 1)).toBeNull();
});
it("conserve l’action lorsque la consultation distante échoue", async () => {
  enqueueStremioOutbox(item(1, Date.now(), 1_394_000));
  mocks.get.mockRejectedValueOnce(new Error("offline"));
  expect(await flushStremioOutbox("test")).toMatchObject({ remaining: 1, flushed: 0 });
  expect(mocks.put).not.toHaveBeenCalled();
});

it("transmet les suppressions puis accepte une lecture plus récente sans rejouer la suppression", () => {
  const t = Date.now() - 10_000;
  const initial = { ...base, positionMs: 1_394_000, updatedAt: t };
  expect(importConnectHistory([initial])).toBe(1);
  const deletion = connectHistory([], [], [{ titleKey: "catalog:" + meta.id, deletedAt: t + 1000 }]);
  expect(importConnectHistory(deletion)).toBe(1);
  expect(readResumeEntry(meta.id, 1, 1)).toBeNull();
  expect(importConnectHistory([initial])).toBe(0);
  expect(importConnectHistory([{ ...initial, positionMs: 42_000, updatedAt: t + 2000 }])).toBe(1);
  expect(importConnectHistory(deletion)).toBe(0);
  expect(readResumeEntry(meta.id, 1, 1)?.ms).toBe(42_000);
});

it("transmet un retour volontaire et sa version sans déclencher un conflit", () => {
  const t = Date.now() - 1000;
  const input = { meta, episode, durationMs: base.durationMs, updatedAt: t, positionMs: 1_394_000 };
  lumaStore().recordProgress({ ...input, deviceId: "mac" });
  lumaStore("phone").recordProgress({ ...input, updatedAt: t + 100, positionMs: 900_000,
    deviceId: "phone", intent: "explicit_seek", sessionId: "session-1" });
  const entry = lumaStore("phone").getSnapshot().document.resumes[0];
  const rows = connectHistory([{ kind: "local", entry, at: entry.updatedAt }]);
  expect(rows[0]).toMatchObject({ deviceId: "phone", intent: "explicit_seek", sessionId: "session-1", revision: entry.revision });
  expect(importConnectHistory(rows)).toBe(1);
  expect(lumaStore().getSnapshot().conflicts ?? []).toHaveLength(0);
  expect(readResumeEntry(meta.id, 1, 1)?.ms).toBe(900_000);
});

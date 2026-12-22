import { removeTitleScenes } from "@/lib/continuity/scene-memory";
import { activeProfileId } from "@/lib/active-profile-id";
import { CONTINUITY_THRESHOLDS, isCompletedPlayback, isStartedPlayback } from "@/lib/continuity";
import { undismissCw } from "@/lib/cw-dismiss";
import type { Meta } from "@/lib/cinemeta";
import type { PlayEpisode } from "@/lib/view";
import {
  LUMA_QUEUE_LIMIT,
  LUMA_RESUME_LIMIT,
  LUMA_RESUME_RETENTION_MS,
  lumaRefKey,
  lumaTitleKey,
  type LumaAuthority,
  type LumaDocumentV1,
  type LumaError,
  type LumaMediaInput,
  type LumaProgressInput,
  type LumaQueueItem,
  type LumaResult,
  type LumaResumeEntry,
  type LumaSnapshot,
  type LumaSyncConflict,
  type LumaTombstone,
} from "./types";
import {
  getOrCreateDeviceId,
  loadLumaDocument,
  lumaInput,
  lumaStorageKey,
  parseLumaStorageEvent,
  saveLumaDocument,
} from "./storage";

type Listener = () => void;

function rid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function error(code: LumaError["code"], message: string): LumaResult<never> {
  return { ok: false, error: { code, message } };
}

export class LumaStore {
  readonly profileId: string;
  private snapshot: LumaSnapshot;
  private readonly listeners = new Set<Listener>();
  private progressTimer: ReturnType<typeof setTimeout> | null = null;
  private lastProgressWriteAt = 0;

  constructor(profileId: string) {
    this.profileId = profileId || "default";
    const loaded = loadLumaDocument(this.profileId);
    this.snapshot = {
      document: loaded.document,
      persistence: loaded.persistence,
      pendingItemId: null,
      lastError: loaded.persistence === "future-schema"
        ? { code: "future-schema", message: "Ces données LUMA proviennent d’une version plus récente de VAYRA." }
        : null,
    };
    if (loaded.document.migration.completedAt > 0 && loaded.document.revision === 0) this.commit(loaded.document, false);
  }

  getSnapshot = (): LumaSnapshot => this.snapshot;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private blocked(): LumaResult<never> | null {
    if (this.snapshot.persistence !== "future-schema") return null;
    return error("future-schema", "Mettez VAYRA à jour avant de modifier ces données LUMA.");
  }

  private commit(document: LumaDocumentV1, notify = true): void {
    const next: LumaDocumentV1 = {
      ...document,
      revision: document.revision + 1,
      updatedAt: Date.now(),
    };
    const saved = saveLumaDocument(next);
    this.snapshot = {
      ...this.snapshot,
      document: next,
      persistence: saved ? (this.snapshot.persistence === "recovered" ? "recovered" : "ready") : "volatile",
      lastError: saved ? null : { code: "storage-unavailable", message: "LUMA fonctionne en mémoire, mais la persistance locale est indisponible." },
    };
    if (notify) this.emit();
  }

  replaceFromStorage(document: LumaDocumentV1): void {
    if (document.revision <= this.snapshot.document.revision) return;
    this.snapshot = { ...this.snapshot, document, persistence: "ready", lastError: null };
    this.emit();
  }

  add(input: LumaMediaInput): LumaResult<LumaQueueItem> {
    const blocked = this.blocked();
    if (blocked) return blocked;
    const mapped = lumaInput(input.meta, input.episode);
    if (!mapped) return error("invalid-media", "Ce média ne peut pas être conservé dans LUMA sans exposer une source locale.");
    const document = this.snapshot.document;
    const key = lumaRefKey(mapped.ref);
    const duplicate = document.queue.find((item) => lumaRefKey(item.ref) === key);
    if (duplicate) return error("duplicate", "Ce média est déjà dans la file LUMA.");
    if (document.queue.length >= LUMA_QUEUE_LIMIT) return error("queue-full", `La file LUMA est limitée à ${LUMA_QUEUE_LIMIT} éléments.`);
    const item: LumaQueueItem = { id: rid(), ...mapped, addedAt: Date.now() };
    this.commit({ ...document, queue: [...document.queue, item] });
    return { ok: true, value: item };
  }

  toggle(input: LumaMediaInput): LumaResult<LumaQueueItem | null> {
    const mapped = lumaInput(input.meta, input.episode);
    if (!mapped) return error("invalid-media", "Ce média ne peut pas être conservé dans LUMA sans exposer une source locale.");
    const existing = this.snapshot.document.queue.find((item) => lumaRefKey(item.ref) === lumaRefKey(mapped.ref));
    if (existing) {
      this.remove(existing.id);
      return { ok: true, value: null };
    }
    return this.add(input);
  }

  remove(id: string): LumaResult<undefined> {
    const blocked = this.blocked();
    if (blocked) return blocked;
    const document = this.snapshot.document;
    const queue = document.queue.filter((item) => item.id !== id);
    if (queue.length === document.queue.length) return { ok: true, value: undefined };
    this.commit({ ...document, queue });
    if (this.snapshot.pendingItemId === id) this.rejectStart();
    return { ok: true, value: undefined };
  }

  clearQueue(): LumaResult<undefined> {
    const blocked = this.blocked();
    if (blocked) return blocked;
    if (this.snapshot.document.queue.length === 0) return { ok: true, value: undefined };
    this.snapshot = { ...this.snapshot, pendingItemId: null };
    this.commit({ ...this.snapshot.document, queue: [] });
    return { ok: true, value: undefined };
  }

  move(id: string, toIndex: number): LumaResult<undefined> {
    const blocked = this.blocked();
    if (blocked) return blocked;
    const document = this.snapshot.document;
    const from = document.queue.findIndex((item) => item.id === id);
    if (from < 0) return { ok: true, value: undefined };
    const bounded = Math.max(0, Math.min(document.queue.length - 1, Math.floor(toIndex)));
    if (from === bounded) return { ok: true, value: undefined };
    const queue = [...document.queue];
    const [item] = queue.splice(from, 1);
    queue.splice(bounded, 0, item);
    this.commit({ ...document, queue });
    return { ok: true, value: undefined };
  }

  reorder(orderedIds: string[]): LumaResult<undefined> {
    const blocked = this.blocked();
    if (blocked) return blocked;
    const known = new Map(this.snapshot.document.queue.map((item) => [item.id, item]));
    const queue = orderedIds.flatMap((id) => {
      const item = known.get(id);
      if (!item) return [];
      known.delete(id);
      return [item];
    });
    queue.push(...known.values());
    this.commit({ ...this.snapshot.document, queue });
    return { ok: true, value: undefined };
  }

  beginNext(authority: LumaAuthority): LumaResult<LumaQueueItem> {
    if (authority !== "solo") return error("authority-blocked", "La lecture LUMA est disponible après avoir quitté la session partagée ou le cast.");
    const first = this.snapshot.document.queue[0];
    if (!first) return error("queue-empty", "La file LUMA est vide.");
    this.snapshot = { ...this.snapshot, pendingItemId: first.id, lastError: null };
    this.emit();
    return { ok: true, value: first };
  }

  acknowledgeStarted(id: string): LumaResult<undefined> {
    if (this.snapshot.pendingItemId !== id) return { ok: true, value: undefined };
    const document = this.snapshot.document;
    this.snapshot = { ...this.snapshot, pendingItemId: null };
    this.commit({ ...document, queue: document.queue.filter((item) => item.id !== id) });
    return { ok: true, value: undefined };
  }

  rejectStart(message?: string): void {
    this.snapshot = {
      ...this.snapshot,
      pendingItemId: null,
      lastError: message ? { code: "invalid-media", message } : this.snapshot.lastError,
    };
    this.emit();
  }

  setAutoAdvance(enabled: boolean): LumaResult<undefined> {
    const blocked = this.blocked();
    if (blocked) return blocked;
    this.commit({
      ...this.snapshot.document,
      preferences: { ...this.snapshot.document.preferences, autoAdvance: enabled },
    });
    return { ok: true, value: undefined };
  }

  setRememberActivity(enabled: boolean): LumaResult<undefined> {
    const blocked = this.blocked();
    if (blocked) return blocked;
    const document = this.snapshot.document;
    if (!enabled) this.snapshot = { ...this.snapshot, conflicts: [] };
    this.commit({
      ...document,
      resumes: enabled ? document.resumes : [],
      completed: enabled ? document.completed : [],
      preferences: { ...document.preferences, rememberActivity: enabled },
    });
    return { ok: true, value: undefined };
  }

  recordProgress(input: LumaProgressInput): LumaResult<undefined> {
    const blocked = this.blocked();
    if (blocked) return blocked;
    const document = this.snapshot.document;
    if (!document.preferences.rememberActivity) return { ok: true, value: undefined };
    const mapped = lumaInput(input.meta, input.episode);
    if (!mapped) return error("invalid-media", "Cette source n’est pas éligible à la reprise LUMA.");
    const now = input.updatedAt ?? Date.now();
    const titleKey = lumaTitleKey(mapped.ref);
    const positionMs = Math.max(0, input.positionMs);
    const durationMs = Math.max(0, input.durationMs);
    let resumes = document.resumes.filter(
      (entry) => lumaTitleKey(entry.ref) !== titleKey && now - entry.updatedAt <= LUMA_RESUME_RETENTION_MS,
    );
    const started = isStartedPlayback(positionMs, durationMs);
    const completed = isCompletedPlayback(positionMs, durationMs, input.finished);
    const nextRevision = document.revision + 1;
    const deviceId = input.deviceId ?? getOrCreateDeviceId();
    const intent = completed ? "finish" : (input.intent ?? "tick");
    if (!completed && started) {
      resumes.unshift({
        id: rid(),
        ...mapped,
        positionMs,
        durationMs,
        updatedAt: now,
        deviceId,
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        revision: nextRevision,
        intent,
      });
      undismissCw(
        mapped.ref.kind === "catalog" ? mapped.ref.metaId : `local:${mapped.ref.entryId}`,
      );
    }
    resumes = resumes.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, LUMA_RESUME_LIMIT);
    const completedList = (document.completed ?? []).filter((entry) =>
      lumaTitleKey(entry.ref) !== titleKey && now - entry.updatedAt <= LUMA_RESUME_RETENTION_MS);
    if (completed && durationMs >= CONTINUITY_THRESHOLDS.MIN_TRACKABLE_DURATION_MS && mapped.ref.kind === "catalog") {
      completedList.unshift({
        id: rid(),
        ...mapped,
        positionMs: durationMs,
        durationMs,
        updatedAt: now,
        deviceId,
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        revision: nextRevision,
        intent: "finish",
      });
      if (completedList.length > LUMA_RESUME_LIMIT) completedList.pop();
    }
    const tombstones = (document.tombstones ?? []).filter(
      (entry) => entry.titleKey !== titleKey && now - entry.deletedAt <= LUMA_RESUME_RETENTION_MS,
    );
    const remainingConflicts = (this.snapshot.conflicts ?? []).filter((c) => c.titleKey !== titleKey);
    const next: LumaDocumentV1 = {
      ...document,
      resumes,
      completed: completedList,
      tombstones,
      revision: nextRevision,
      updatedAt: now,
    };
    this.snapshot = {
      ...this.snapshot,
      document: next,
      ...(remainingConflicts.length > 0 ? { conflicts: remainingConflicts } : { conflicts: [] }),
    };
    this.emit();
    const elapsed = Date.now() - this.lastProgressWriteAt;
    if (elapsed >= 4_000) this.flushProgress();
    else if (!this.progressTimer) {
      this.progressTimer = setTimeout(() => this.flushProgress(), Math.max(1, 4_000 - elapsed));
    }
    return { ok: true, value: undefined };
  }

  flushProgress(): boolean {
    if (this.progressTimer) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
    const saved = saveLumaDocument(this.snapshot.document);
    if (saved) {
      this.lastProgressWriteAt = Date.now();
      if (this.snapshot.persistence === "volatile" && this.snapshot.lastError?.code === "storage-unavailable") {
        this.snapshot = { ...this.snapshot, persistence: "ready", lastError: null };
        this.emit();
      }
      return true;
    }
    this.snapshot = {
      ...this.snapshot,
      persistence: "volatile",
      lastError: { code: "storage-unavailable", message: "La progression LUMA n’a pas pu être persistée localement." },
    };
    this.emit();
    return false;
  }

  /** Resume points from a paired device: respects deletion tombstones, deduplicates
   *  by title key, flags concurrent divergent device progressions, and applies intent. */
  importResumes(entries: Omit<LumaResumeEntry, "id">[]): LumaResult<number> {
    const blocked = this.blocked();
    if (blocked) return blocked;
    const document = this.snapshot.document;
    if (!document.preferences.rememberActivity) return { ok: true, value: 0 };
    const now = Date.now();
    const activeTombstones = (document.tombstones ?? []).filter(
      (t) => now - t.deletedAt <= LUMA_RESUME_RETENTION_MS,
    );
    const tombstoneByKey = new Map(activeTombstones.map((t) => [t.titleKey, t]));
    const byKey = new Map([...document.resumes, ...(document.completed ?? [])]
      .map((entry) => [lumaTitleKey(entry.ref), entry]));
    const conflictsByKey = new Map((this.snapshot.conflicts ?? []).map((c) => [c.titleKey, c]));
    let changed = 0;
    let conflictsChanged = false;
    for (const entry of entries) {
      if (now - entry.updatedAt > LUMA_RESUME_RETENTION_MS) continue;
      const key = lumaTitleKey(entry.ref);
      const tomb = tombstoneByKey.get(key);
      if (tomb && tomb.deletedAt >= entry.updatedAt) continue;
      const mine = byKey.get(key);
      const remoteEntry: LumaResumeEntry = { ...entry, id: mine?.id ?? rid() };
      if (mine) {
        const differentDevice =
          Boolean(mine.deviceId && remoteEntry.deviceId && mine.deviceId !== remoteEntry.deviceId);
        const sameEpisode =
          mine.ref.episode?.season === remoteEntry.ref.episode?.season &&
          mine.ref.episode?.episode === remoteEntry.ref.episode?.episode;
        const positionDiverged = Math.abs(mine.positionMs - remoteEntry.positionMs) > 60_000;
        const bothInProgress =
          !isCompletedPlayback(mine.positionMs, mine.durationMs) &&
          !isCompletedPlayback(remoteEntry.positionMs, remoteEntry.durationMs);
        const remoteExplicit =
          remoteEntry.intent === "explicit_seek" || remoteEntry.intent === "manual";
        const mineExplicit = mine.intent === "explicit_seek" || mine.intent === "manual";
        if (
          differentDevice &&
          sameEpisode &&
          bothInProgress &&
          positionDiverged &&
          !remoteExplicit &&
          !mineExplicit
        ) {
          const conflict: LumaSyncConflict = {
            titleKey: key,
            local: mine,
            remote: remoteEntry,
            detectedAt: now,
          };
          const pending = conflictsByKey.get(key);
          if (!pending || remoteEntry.updatedAt > pending.remote.updatedAt) {
            conflictsByKey.set(key, conflict);
            conflictsChanged = true;
          }
          // Until the viewer chooses, all surfaces keep the local position.
          continue;
        }
        if (mine.updatedAt >= remoteEntry.updatedAt) continue;
        const pending = conflictsByKey.get(key);
        if (pending && remoteEntry.updatedAt <= pending.remote.updatedAt) continue;
        if (conflictsByKey.delete(key)) conflictsChanged = true;
      }
      tombstoneByKey.delete(key);
      byKey.set(key, remoteEntry);
      changed++;
    }
    if (changed === 0 && !conflictsChanged) return { ok: true, value: 0 };
    if (conflictsChanged) {
      this.snapshot = { ...this.snapshot, conflicts: [...conflictsByKey.values()] };
    }
    if (changed === 0) {
      this.emit();
      return { ok: true, value: 0 };
    }
    const sorted = [...byKey.values()].sort((a, b) => b.updatedAt - a.updatedAt);
    const finished = (r: LumaResumeEntry) => isCompletedPlayback(r.positionMs, r.durationMs);
    const resumes = sorted.filter((r) => !finished(r)).slice(0, LUMA_RESUME_LIMIT);
    const completed = sorted.filter(finished).slice(0, LUMA_RESUME_LIMIT);
    const tombstones = [...tombstoneByKey.values()]
      .sort((a, b) => b.deletedAt - a.deletedAt)
      .slice(0, LUMA_RESUME_LIMIT * 2);
    this.commit({ ...document, resumes, completed, tombstones });
    return { ok: true, value: changed };
  }

  resolveSyncConflict(titleKey: string, choice: "local" | "remote"): LumaResult<undefined> {
    const blocked = this.blocked();
    if (blocked) return blocked;
    const conflicts = this.snapshot.conflicts ?? [];
    const target = conflicts.find((c) => c.titleKey === titleKey);
    if (!target) return { ok: true, value: undefined };
    const chosen = choice === "local" ? target.local : target.remote;
    const now = Date.now();
    const document = this.snapshot.document;
    const resumes = [
      { ...chosen, updatedAt: Math.max(now, target.local.updatedAt + 1, target.remote.updatedAt + 1),
        deviceId: getOrCreateDeviceId(), revision: document.revision + 1, intent: "manual" as const },
      ...document.resumes.filter((entry) => lumaTitleKey(entry.ref) !== titleKey),
    ]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, LUMA_RESUME_LIMIT);
    this.snapshot = {
      ...this.snapshot,
      conflicts: conflicts.filter((c) => c.titleKey !== titleKey),
    };
    this.commit({ ...document, resumes });
    return { ok: true, value: undefined };
  }

  isTombstoned(titleKey: string, updatedAt: number): boolean {
    const now = Date.now();
    return (this.snapshot.document.tombstones ?? []).some(
      (t) =>
        t.titleKey === titleKey &&
        now - t.deletedAt <= LUMA_RESUME_RETENTION_MS &&
        t.deletedAt >= updatedAt,
    );
  }

  private addTombstones(
    existing: LumaTombstone[] | undefined,
    titleKeys: string[],
    now = Date.now(),
  ): LumaTombstone[] {
    const deviceId = getOrCreateDeviceId();
    const map = new Map(
      (existing ?? [])
        .filter((t) => now - t.deletedAt <= LUMA_RESUME_RETENTION_MS)
        .map((t) => [t.titleKey, t]),
    );
    for (const key of titleKeys) {
      if (!key) continue;
      map.set(key, { titleKey: key, deletedAt: now, deviceId });
    }
    return [...map.values()]
      .sort((a, b) => b.deletedAt - a.deletedAt)
      .slice(0, LUMA_RESUME_LIMIT * 2);
  }

  clearResume(id: string): LumaResult<undefined> {
    const blocked = this.blocked();
    if (blocked) return blocked;
    const document = this.snapshot.document;
    const removedKeys = [...document.resumes, ...(document.completed ?? [])]
      .filter((entry) => entry.id === id)
      .map((entry) => lumaTitleKey(entry.ref));
    const tombstones = this.addTombstones(document.tombstones, removedKeys);
    this.commit({
      ...document,
      resumes: document.resumes.filter((entry) => entry.id !== id),
      completed: document.completed?.filter((entry) => entry.id !== id),
      tombstones,
    });
    return { ok: true, value: undefined };
  }

  clearResumeForMeta(metaId: string, deletedAt = Date.now()): LumaResult<undefined> {
    const blocked = this.blocked();
    if (blocked) return blocked;
    const document = this.snapshot.document;
    const matchesMeta = (entry: LumaResumeEntry) =>
      entry.ref.kind === "catalog"
        ? entry.ref.metaId === metaId
        : `local:${entry.ref.entryId}` === metaId || entry.ref.entryId === metaId;
    const resumes = document.resumes.filter((entry) => !matchesMeta(entry));
    const completed = document.completed?.filter((entry) => !matchesMeta(entry));
    const key = metaId.startsWith("local:") ? metaId : `catalog:${metaId}`;
    if (this.profileId === activeProfileId()) removeTitleScenes(metaId);
    const tombstones = this.addTombstones(document.tombstones, [key], deletedAt);
    this.snapshot = { ...this.snapshot, conflicts: this.snapshot.conflicts?.filter((c) => c.titleKey !== key) };
    this.commit({ ...document, resumes, completed, tombstones });
    return { ok: true, value: undefined };
  }

  dispose(flush = true): void {
    if (flush) {
      this.flushProgress();
    } else if (this.progressTimer) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
    this.listeners.clear();
  }
}

const stores = new Map<string, LumaStore>();

export function lumaStore(profileId = activeProfileId()): LumaStore {
  const id = profileId || "default";
  let store = stores.get(id);
  if (!store) {
    store = new LumaStore(id);
    stores.set(id, store);
  }
  return store;
}

export function disposeLumaStore(profileId: string): void {
  const id = profileId || "default";
  const existing = stores.get(id);
  if (existing) {
    existing.dispose(false);
    stores.delete(id);
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    for (const store of stores.values()) {
      if (event.key !== lumaStorageKey(store.profileId)) continue;
      const document = parseLumaStorageEvent(event.newValue, store.profileId);
      if (document) store.replaceFromStorage(document);
    }
  });
}

export function lumaQueueKey(meta: Meta, episode?: PlayEpisode): string | null {
  const mapped = lumaInput(meta, episode);
  return mapped ? lumaRefKey(mapped.ref) : null;
}

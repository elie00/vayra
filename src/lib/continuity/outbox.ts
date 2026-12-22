import { activeProfileId } from "@/lib/active-profile-id";
import { isActivityRecordingEnabled } from "@/lib/luma/activity-privacy";
import { libraryGetOne, libraryPut, type LibraryItem } from "@/lib/stremio";

const OUTBOX_PREFIX = "vayra.sync.outbox.v1";
const OUTBOX_LIMIT = 100;
const OUTBOX_TTL_MS = 30 * 24 * 60 * 60 * 1_000;

export type StremioOutboxItem = {
  kind: "stremio-library";
  id: string;
  item: LibraryItem;
  updatedAt: number;
  explicitSeekAt?: number;
  version?: string;
};

export type SyncOutboxEntry = StremioOutboxItem;

function storageKey(profileId = activeProfileId()): string {
  return `${OUTBOX_PREFIX}.${encodeURIComponent(profileId || "default")}`;
}

function readRaw(profileId = activeProfileId(), now = Date.now()): SyncOutboxEntry[] {
  try {
    const raw = localStorage.getItem(storageKey(profileId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is SyncOutboxEntry => {
        if (!entry || typeof entry !== "object") return false;
        const e = entry as Partial<SyncOutboxEntry>;
        return (
          e.kind === "stremio-library" &&
          typeof e.id === "string" &&
          e.id.length > 0 &&
          typeof e.updatedAt === "number" &&
          Number.isFinite(e.updatedAt) &&
          now - e.updatedAt <= OUTBOX_TTL_MS &&
          Boolean(e.item && typeof e.item === "object" && typeof e.item._id === "string")
        );
      })
      .sort((a, b) => a.updatedAt - b.updatedAt)
      .slice(-OUTBOX_LIMIT);
  } catch {
    return [];
  }
}

function writeRaw(entries: SyncOutboxEntry[], profileId = activeProfileId()): void {
  try {
    const trimmed = entries.slice(-OUTBOX_LIMIT);
    if (trimmed.length === 0) localStorage.removeItem(storageKey(profileId));
    else localStorage.setItem(storageKey(profileId), JSON.stringify(trimmed));
  } catch {}
}

export function listOutboxEntries(profileId = activeProfileId()): SyncOutboxEntry[] {
  return readRaw(profileId);
}

export function outboxSize(profileId = activeProfileId()): number {
  return readRaw(profileId).length;
}

export function clearOutbox(profileId = activeProfileId()): void {
  writeRaw([], profileId);
}

/**
 * Enqueue a Stremio library write when offline or when a remote put fails.
 * Never persists authKey or credentials — live auth is passed at flush time.
 */
export function enqueueStremioOutbox(
  item: LibraryItem,
  opts?: { updatedAt?: number; explicitSeekAt?: number; profileId?: string },
): void {
  const pid = opts?.profileId ?? activeProfileId();
  const now = opts?.updatedAt ?? Date.now();
  const entries = readRaw(pid, now);
  const idx = entries.findIndex((e) => e.kind === "stremio-library" && e.id === item._id);
  const next: StremioOutboxItem = {
    kind: "stremio-library",
    id: item._id,
    version: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
    item,
    updatedAt: now,
    ...(opts?.explicitSeekAt && opts.explicitSeekAt > 0
      ? { explicitSeekAt: opts.explicitSeekAt }
      : {}),
  };
  if (idx >= 0) {
    const prev = entries[idx];
    if (prev.updatedAt > now && !(next.explicitSeekAt && next.explicitSeekAt > prev.updatedAt)) {
      return;
    }
    entries[idx] = {
      ...next,
      explicitSeekAt: Math.max(prev.explicitSeekAt ?? 0, next.explicitSeekAt ?? 0) || undefined,
    };
  } else {
    entries.push(next);
  }
  entries.sort((a, b) => a.updatedAt - b.updatedAt);
  writeRaw(entries, pid);
}

export type OutboxFlushResult = {
  flushed: number;
  droppedStale: number;
  remaining: number;
};

const pendingByProfile = new Map<string, Promise<OutboxFlushResult>>();

function sameWrite(a: SyncOutboxEntry, b: SyncOutboxEntry): boolean {
  return a.id === b.id && a.version === b.version && a.updatedAt === b.updatedAt;
}

// Reconcile against a fresh snapshot after each await. A concurrent seek or
// episode change can replace the same title while its previous PUT is in flight.
async function reconcile(authKey: string, profileId: string): Promise<OutboxFlushResult> {
  let flushed = 0;
  let droppedStale = 0;
  for (const entry of readRaw(profileId)) {
    try {
      const remote = await libraryGetOne(authKey, entry.id, { requireResponse: true });
      if (!isActivityRecordingEnabled(profileId)) break;
      if (!readRaw(profileId).some((pending) => sameWrite(pending, entry))) continue;
      const watchedAt = Date.parse(remote?.state?.lastWatched ?? "");
      const remoteAt = Number.isFinite(watchedAt) ? watchedAt : Date.parse(remote?._mtime ?? "");
      const localAt = Math.max(entry.updatedAt, entry.explicitSeekAt ?? 0);
      if (remote && Number.isFinite(remoteAt) && remoteAt >= localAt) {
        // A newer position may be smaller (rewind), zero (completion), or on E2.
        droppedStale++;
      } else {
        await libraryPut(authKey, entry.item);
        flushed++;
      }
      writeRaw(readRaw(profileId).filter((pending) => !sameWrite(pending, entry)), profileId);
    } catch {
      // Neither a failed read nor a failed write acknowledges a pending action.
      continue;
    }
  }
  return { flushed, droppedStale, remaining: outboxSize(profileId) };
}

export async function flushStremioOutbox(
  authKey: string | null,
  profileId = activeProfileId(),
): Promise<OutboxFlushResult> {
  if (!authKey || !isActivityRecordingEnabled(profileId) || (typeof navigator !== "undefined" && navigator.onLine === false)) {
    return { flushed: 0, droppedStale: 0, remaining: outboxSize(profileId) };
  }
  const pending = pendingByProfile.get(profileId);
  if (pending) return pending;
  const task = reconcile(authKey, profileId).finally(() => pendingByProfile.delete(profileId));
  pendingByProfile.set(profileId, task);
  return task;
}

import { activeProfileId } from "@/lib/active-profile-id";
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

let inflightFlush: Promise<OutboxFlushResult> | null = null;

/**
 * Reconciles queued offline Stremio updates against current remote state.
 * Drops entries superseded by a fresher remote session (unless overridden by a
 * newer explicit user seek), and retains entries whose network put still fails.
 */
export async function flushStremioOutbox(
  authKey: string | null,
  profileId = activeProfileId(),
): Promise<OutboxFlushResult> {
  if (!authKey) return { flushed: 0, droppedStale: 0, remaining: outboxSize(profileId) };
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { flushed: 0, droppedStale: 0, remaining: outboxSize(profileId) };
  }
  if (inflightFlush) return inflightFlush;
  inflightFlush = (async () => {
    const entries = readRaw(profileId);
    if (entries.length === 0) return { flushed: 0, droppedStale: 0, remaining: 0 };
    const remaining: SyncOutboxEntry[] = [];
    let flushed = 0;
    let droppedStale = 0;
    for (const entry of entries) {
      try {
        const remote = await libraryGetOne(authKey, entry.id).catch(() => null);
        if (remote) {
          const remoteMtime = Date.parse(remote.state?.lastWatched ?? remote._mtime ?? "");
          const remoteVid = remote.state?.video_id ?? remote._id;
          const entryVid = entry.item.state?.video_id ?? entry.item._id;
          const remoteMs = remote.state?.timeOffset ?? 0;
          const ourMs = entry.item.state?.timeOffset ?? 0;
          const explicitAfterRemote =
            (entry.explicitSeekAt ?? 0) > (Number.isFinite(remoteMtime) ? remoteMtime : 0);
          if (
            !explicitAfterRemote &&
            Number.isFinite(remoteMtime) &&
            remoteMtime > entry.updatedAt &&
            remoteVid === entryVid &&
            remoteMs > ourMs + 60_000
          ) {
            droppedStale += 1;
            continue;
          }
        }
        await libraryPut(authKey, entry.item);
        flushed += 1;
      } catch {
        remaining.push(entry);
      }
    }
    writeRaw(remaining, profileId);
    return { flushed, droppedStale, remaining: remaining.length };
  })().finally(() => {
    inflightFlush = null;
  });
  return inflightFlush;
}

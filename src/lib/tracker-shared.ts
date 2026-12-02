import { activeProfileId, activeProfileIsPrimary } from "@/lib/active-profile-id";

export function createTrackerSessionStore<T>(
  baseKey: string,
  parse: (raw: unknown) => T | null,
  isValidSession: (s: T) => boolean,
  fallbackRead?: (write: (s: T) => void) => T | null,
) {
  const keyFor = () => `${baseKey}.${activeProfileId()}`;
  const subscribers = new Set<() => void>();
  let cached: T | null = null;
  let loaded = false;

  const write = (session: T | null) => {
    try {
      if (session) localStorage.setItem(keyFor(), JSON.stringify(session));
      else localStorage.removeItem(keyFor());
    } catch {
      return;
    }
  };

  const read = (): T | null => {
    try {
      const key = keyFor();
      let raw = localStorage.getItem(key);
      if (!raw) {
        const legacy = localStorage.getItem(baseKey);
        if (legacy && activeProfileIsPrimary()) {
          localStorage.setItem(key, legacy);
          localStorage.removeItem(baseKey);
          raw = legacy;
        }
      }
      if (raw) {
        const parsed = parse(JSON.parse(raw));
        if (parsed) return parsed;
      }
      if (fallbackRead) return fallbackRead((s) => write(s));
      return null;
    } catch {
      return null;
    }
  };

  const ensureLoaded = () => {
    if (loaded) return;
    loaded = true;
    cached = read();
  };

  const getSession = (): T | null => {
    ensureLoaded();
    return cached;
  };

  const setSession = (session: T | null): void => {
    ensureLoaded();
    cached = session;
    write(session);
    for (const fn of subscribers) fn();
  };

  const resetForProfile = (): void => {
    loaded = false;
    cached = null;
    for (const fn of subscribers) fn();
  };

  const subscribeSession = (fn: () => void): (() => void) => {
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  };

  const isAuthenticated = (): boolean => {
    const s = getSession();
    return s !== null && isValidSession(s);
  };

  return {
    getSession,
    setSession,
    resetForProfile,
    subscribeSession,
    isAuthenticated,
  };
}

export function createSingleflight<T>(run: () => Promise<T>): () => Promise<T> {
  let inflight: Promise<T> | null = null;
  return () => {
    if (inflight) return inflight;
    inflight = run().finally(() => {
      inflight = null;
    });
    return inflight;
  };
}

export type AnimeSyncEvent =
  | { kind: "syncing"; title: string; episode: number }
  | { kind: "ok"; title: string; episode: number }
  | { kind: "watching"; title: string }
  | { kind: "error"; title: string; message: string };

export function createAnimeSyncEngine<Id>({
  sentKeyBase,
  isAuthenticated,
  resolveId,
  fetchEntry,
  setWatching,
  saveProgress,
  isAuthError,
  unconfirmedMessage,
  unreachableMessage,
}: {
  sentKeyBase: string;
  isAuthenticated: () => boolean;
  resolveId: (harborId: string) => Promise<Id | null>;
  fetchEntry: (id: Id) => Promise<{
    total: number;
    currentProgress: number;
    hasEntry: boolean;
    isPlanning: boolean;
  } | null>;
  setWatching: (id: Id) => Promise<void>;
  saveProgress: (id: Id, episode: number, completed: boolean) => Promise<boolean>;
  isAuthError: (e: unknown) => boolean;
  unconfirmedMessage: string;
  unreachableMessage: string;
}) {
  const listeners = new Set<(e: AnimeSyncEvent) => void>();
  let last: AnimeSyncEvent | null = null;
  const inflight = new Set<string>();
  const watchingMarked = new Set<string>();

  const sentKey = () => `${sentKeyBase}.${activeProfileId()}`;
  const emit = (e: AnimeSyncEvent) => {
    last = e;
    for (const fn of listeners) fn(e);
  };

  const loadSent = (): Record<string, number> => {
    try {
      return JSON.parse(localStorage.getItem(sentKey()) ?? "{}") as Record<string, number>;
    } catch {
      return {};
    }
  };

  const saveSent = (map: Record<string, number>) => {
    try {
      localStorage.setItem(sentKey(), JSON.stringify(map));
    } catch {
      return;
    }
  };

  const subscribeSync = (fn: (e: AnimeSyncEvent) => void): (() => void) => {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  };

  const getLastSync = (): AnimeSyncEvent | null => last;

  const resetForProfile = () => {
    inflight.clear();
    watchingMarked.clear();
  };

  const markWatching = async (harborId: string, title: string): Promise<void> => {
    if (!isAuthenticated() || watchingMarked.has(harborId)) return;
    watchingMarked.add(harborId);
    try {
      const id = await resolveId(harborId);
      if (id == null) {
        watchingMarked.delete(harborId);
        return;
      }
      const entry = await fetchEntry(id);
      if (!entry || (entry.hasEntry && !entry.isPlanning)) return;
      await setWatching(id);
      emit({ kind: "watching", title });
    } catch (e) {
      watchingMarked.delete(harborId);
      if (isAuthError(e)) return;
    }
  };

  const syncProgress = async (
    harborId: string,
    episode: number | undefined,
    title: string,
  ): Promise<void> => {
    if (!isAuthenticated()) return;
    const ep = episode ?? 1;
    if (!Number.isFinite(ep) || ep < 1) return;

    const sent = loadSent();
    if ((sent[harborId] ?? 0) >= ep) return;

    const flightKey = `${harborId}|${ep}`;
    if (inflight.has(flightKey)) return;
    inflight.add(flightKey);

    try {
      const id = await resolveId(harborId);
      if (id == null) return;
      const entry = await fetchEntry(id);
      if (!entry) return;

      if (ep <= entry.currentProgress) {
        sent[harborId] = entry.currentProgress;
        saveSent(sent);
        return;
      }

      const completed = entry.total > 0 && ep >= entry.total;
      emit({ kind: "syncing", title, episode: ep });
      const ok = await saveProgress(id, ep, completed);
      if (ok) {
        sent[harborId] = ep;
        saveSent(sent);
        emit({ kind: "ok", title, episode: ep });
      } else {
        emit({ kind: "error", title, message: unconfirmedMessage });
      }
    } catch (e) {
      if (isAuthError(e)) return;
      emit({ kind: "error", title, message: unreachableMessage });
    } finally {
      inflight.delete(flightKey);
    }
  };

  return { subscribeSync, getLastSync, resetForProfile, markWatching, syncProgress };
}

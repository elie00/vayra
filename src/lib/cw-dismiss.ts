import { useSyncExternalStore } from "react";
import { viewingKey } from "./active-profile-id";
import { registerProfileCacheReset } from "./profile-reset";
import type { LibraryItem } from "./stremio";

const DISMISSED_KEY = "harbor.cw.dismissed.v1";
const SIMKL_KEY = "harbor.cw.dismissed.simkl";
const listeners = new Set<() => void>();
let version = 0;

let cachedKey = "";
let cachedRaw: string | null = null;
let cachedSet = new Set<string>();

let cachedSimklRaw: string | null = null;
let cachedSimklSet = new Set<string>();

function readDismissedSet(): Set<string> {
  try {
    const key = viewingKey(DISMISSED_KEY);
    const raw = localStorage.getItem(key);
    if (key === cachedKey && raw === cachedRaw) return cachedSet;
    cachedKey = key;
    cachedRaw = raw;
    if (!raw) {
      cachedSet = new Set();
      return cachedSet;
    }
    const arr = JSON.parse(raw);
    cachedSet = new Set(Array.isArray(arr) ? arr.filter((v): v is string => typeof v === "string") : []);
    return cachedSet;
  } catch {
    return new Set();
  }
}

function writeDismissedSet(next: Set<string>): void {
  const key = viewingKey(DISMISSED_KEY);
  const raw = JSON.stringify([...next]);
  cachedKey = key;
  cachedRaw = raw;
  cachedSet = next;
  try {
    localStorage.setItem(key, raw);
  } catch {}
}

function readSimklSet(): Set<string> {
  try {
    const raw = localStorage.getItem(SIMKL_KEY);
    if (raw === cachedSimklRaw) return cachedSimklSet;
    cachedSimklRaw = raw;
    if (!raw) {
      cachedSimklSet = new Set();
      return cachedSimklSet;
    }
    const parsed = JSON.parse(raw);
    const arr = Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
    const migrated = arr.map((v) => (v.startsWith("simkl|") ? v : `simkl|${v}`));
    cachedSimklSet = new Set(migrated);
    if (migrated.some((v, i) => v !== arr[i])) {
      const nextRaw = JSON.stringify([...cachedSimklSet]);
      cachedSimklRaw = nextRaw;
      localStorage.setItem(SIMKL_KEY, nextRaw);
    }
    return cachedSimklSet;
  } catch {
    return new Set();
  }
}

function writeSimklSet(next: Set<string>): void {
  const raw = JSON.stringify([...next]);
  cachedSimklRaw = raw;
  cachedSimklSet = next;
  try {
    localStorage.setItem(SIMKL_KEY, raw);
  } catch {}
}

function emit(): void {
  version += 1;
  listeners.forEach((l) => l());
}

export function isCwDismissedId(metaId: string): boolean {
  if (!metaId) return false;
  return readDismissedSet().has(metaId);
}

export function isCwDismissed(item: LibraryItem): boolean {
  return (
    isCwDismissedId(item._id) ||
    (item.external === "simkl" && readSimklSet().has(`simkl|${item._id}`))
  );
}

export function dismissCwById(metaId: string, opts?: { external?: "simkl" }): void {
  if (!metaId) return;
  let changed = false;
  const set = readDismissedSet();
  if (!set.has(metaId)) {
    const next = new Set(set);
    next.add(metaId);
    writeDismissedSet(next);
    changed = true;
  }
  if (opts?.external === "simkl") {
    const simkl = readSimklSet();
    const simklKey = `simkl|${metaId}`;
    if (!simkl.has(simklKey)) {
      const nextSimkl = new Set(simkl);
      nextSimkl.add(simklKey);
      writeSimklSet(nextSimkl);
      changed = true;
    }
  }
  if (changed) emit();
}

export function dismissCw(item: LibraryItem, authKey: string | null): void {
  void authKey;
  dismissCwById(item._id, item.external === "simkl" ? { external: "simkl" } : undefined);
}

export function restoreDismissedCw(item: LibraryItem, authKey: string | null): void {
  void authKey;
  let changed = false;
  const set = readDismissedSet();
  if (set.has(item._id)) {
    const next = new Set(set);
    next.delete(item._id);
    writeDismissedSet(next);
    changed = true;
  }
  if (item.external === "simkl") {
    const simkl = readSimklSet();
    const simklKey = `simkl|${item._id}`;
    if (simkl.has(simklKey) || simkl.has(item._id)) {
      const nextSimkl = new Set(simkl);
      nextSimkl.delete(simklKey);
      nextSimkl.delete(item._id);
      writeSimklSet(nextSimkl);
      changed = true;
    }
  }
  if (changed) emit();
}

export function undismissCw(metaId: string): void {
  if (!metaId) return;
  let changed = false;
  const set = readDismissedSet();
  if (set.has(metaId)) {
    const next = new Set(set);
    next.delete(metaId);
    writeDismissedSet(next);
    changed = true;
  }
  const simkl = readSimklSet();
  const simklKey = `simkl|${metaId}`;
  if (simkl.has(simklKey) || simkl.has(metaId)) {
    const nextSimkl = new Set(simkl);
    nextSimkl.delete(simklKey);
    nextSimkl.delete(metaId);
    writeSimklSet(nextSimkl);
    changed = true;
  }
  if (changed) emit();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function useCwDismissVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => version,
  );
}

registerProfileCacheReset(() => {
  cachedKey = "";
  cachedRaw = null;
  cachedSet = new Set();
  emit();
});

import { useSyncExternalStore } from "react";

export type AutoSyncStatus = "idle" | "analyzing" | "synced" | "declined" | "error";

export type AutoSyncSnapshot = {
  status: AutoSyncStatus;
  canTrigger: boolean;
  offsetSec: number | null;
  reason: string | null;
};

const INITIAL_SNAPSHOT: AutoSyncSnapshot = {
  status: "idle",
  canTrigger: false,
  offsetSec: null,
  reason: null,
};

let snapshot: AutoSyncSnapshot = INITIAL_SNAPSHOT;
let triggerFn: (() => void) | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function setAutoSyncState(patch: Partial<AutoSyncSnapshot>): void {
  const next: AutoSyncSnapshot = {
    status: patch.status !== undefined ? patch.status : snapshot.status,
    canTrigger: patch.canTrigger !== undefined ? patch.canTrigger : snapshot.canTrigger,
    offsetSec: patch.offsetSec !== undefined ? patch.offsetSec : snapshot.offsetSec,
    reason: patch.reason !== undefined ? patch.reason : snapshot.reason,
  };
  if (
    next.status === snapshot.status &&
    next.canTrigger === snapshot.canTrigger &&
    next.offsetSec === snapshot.offsetSec &&
    next.reason === snapshot.reason
  ) {
    return;
  }
  snapshot = next;
  emit();
}

export function resetAutoSyncState(): void {
  if (
    snapshot.status === INITIAL_SNAPSHOT.status &&
    snapshot.canTrigger === INITIAL_SNAPSHOT.canTrigger &&
    snapshot.offsetSec === INITIAL_SNAPSHOT.offsetSec &&
    snapshot.reason === INITIAL_SNAPSHOT.reason
  ) {
    return;
  }
  snapshot = INITIAL_SNAPSHOT;
  emit();
}

export function registerAutoSyncTrigger(fn: (() => void) | null): void {
  triggerFn = fn;
}

export function triggerManualAutoSync(): void {
  triggerFn?.();
}

export function useAutoSyncState(): AutoSyncSnapshot {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => snapshot,
    () => INITIAL_SNAPSHOT,
  );
}

import { viewingKey } from "@/lib/active-profile-id";
import { isActivityRecordingEnabled } from "@/lib/luma/activity-privacy";
import { registerProfileCacheReset } from "@/lib/profile-reset";
import { buildAffinity } from "./affinity";
import { freshAffinity, type DiscoverStore, type EventKind, type ProfileSnapshot } from "./types";

const KEY = "harbor.discover.v1";
const MAX_EVENTS = 500;
const PERSIST_DEBOUNCE_MS = 5000;
const DUP_WINDOW_MS = 90_000;

let scope = viewingKey(KEY);
let mem: DiscoverStore = load();
const subs = new Set<() => void>();
let persistTimer: number | null = null;
let affinityDirty = false;

function flushAffinity() {
  if (!affinityDirty) return;
  mem.affinity = buildAffinity(mem.events, Date.now());
  affinityDirty = false;
}

function load(): DiscoverStore {
  try {
    const raw = localStorage.getItem(scope);
    if (!raw) return { events: [], affinity: freshAffinity() };
    const parsed = JSON.parse(raw);
    return {
      events: Array.isArray(parsed.events) ? parsed.events : [],
      affinity: parsed.affinity ?? freshAffinity(),
    };
  } catch {
    return { events: [], affinity: freshAffinity() };
  }
}

function persist() {
  persistTimer = null;
  flushAffinity();
  try {
    localStorage.setItem(scope, JSON.stringify(mem));
  } catch {
    mem = { ...mem, events: mem.events.slice(-Math.floor(MAX_EVENTS / 2)) };
    try {
      localStorage.setItem(scope, JSON.stringify(mem));
    } catch { /* constrained storage */ }
  }
}

function ensureScope() {
  const key = viewingKey(KEY);
  if (key === scope) return;
  if (persistTimer != null) {
    clearTimeout(persistTimer);
    persist();
  }
  scope = key;
  affinityDirty = false;
  mem = load();
}

function persistSoon() {
  if (persistTimer != null) return;
  persistTimer = window.setTimeout(persist, PERSIST_DEBOUNCE_MS);
}

function notify() {
  subs.forEach((fn) => fn());
}

export function trackEvent(id: string, kind: EventKind, meta?: ProfileSnapshot, ts?: number) {
  if (!id || !isActivityRecordingEnabled()) return;
  ensureScope();
  const now = ts ?? Date.now();
  const recent = mem.events.find((event) => event.id === id && event.kind === kind && Math.abs(now - event.ts) < DUP_WINDOW_MS);
  if (recent) {
    if (meta) recent.meta = meta;
  } else {
    mem.events.push({ id, kind, ts: now, meta });
    while (mem.events.length > MAX_EVENTS) mem.events.shift();
  }
  affinityDirty = true;
  persistSoon();
  notify();
}

export function getStore(): DiscoverStore {
  ensureScope();
  flushAffinity();
  return mem;
}

export function subscribe(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

export function clearStore() {
  ensureScope();
  if (persistTimer != null) clearTimeout(persistTimer);
  persistTimer = null;
  affinityDirty = false;
  mem = { events: [], affinity: freshAffinity() };
  try {
    localStorage.removeItem(scope);
  } catch {
    /* ignore */
  }
  notify();
}

registerProfileCacheReset(() => {
  ensureScope();
  notify();
});

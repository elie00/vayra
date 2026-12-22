import { CONTINUITY_THRESHOLDS } from "./continuity/thresholds";
import { viewingKey } from "@/lib/active-profile-id";
const KEY = "harbor.resume";

type Entry = { ms: number; t: number; durationMs?: number; cleared?: boolean };

function entryKey(id: string, season?: number, episode?: number): string {
  if (typeof season === "number" && typeof episode === "number") {
    return `${id}|s${season}e${episode}`;
  }
  return id;
}

function readAll(): Record<string, Entry> {
  try {
    const raw = localStorage.getItem(viewingKey(KEY));
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeAll(all: Record<string, Entry>): void {
  try {
    localStorage.setItem(viewingKey(KEY), JSON.stringify(all));
  } catch {
    /* noop */
  }
}

export function saveResumeMs(
  id: string,
  ms: number,
  season?: number,
  episode?: number,
  durationMs?: number,
): void {
  if (!Number.isFinite(ms) || ms < 0) return;
  if (typeof season === "number" && typeof episode === "number") {
    if (season < 0 || episode < 1) return;
  }
  const all = readAll();
  all[entryKey(id, season, episode)] = { ms, t: Date.now(), ...(durationMs && durationMs > 0 ? { durationMs } : {}) };
  writeAll(all);
}

export function saveResumeBatch(
  entries: { id: string; ms: number; season?: number; episode?: number; t?: number; durationMs?: number; cleared?: boolean }[],
): void {
  if (entries.length === 0) return;
  const all = readAll();
  const now = Date.now();
  for (const e of entries) {
    if (!Number.isFinite(e.ms) || e.ms < 0) continue;
    if (typeof e.season === "number" && typeof e.episode === "number") {
      if (e.season < 0 || e.episode < 1) continue;
    }
    const key = entryKey(e.id, e.season, e.episode);
    const previous = all[key];
    if (!e.id || key === "__proto__" || (e.season == null) !== (e.episode == null)) continue;
    if (e.t != null && (!Number.isFinite(e.t) || e.t > now + 300_000)) continue;
    if (previous && (e.t == null || previous.t >= e.t)) continue;
    all[key] = { ms: e.cleared ? 0 : e.ms, t: e.t ?? now,
      ...(e.durationMs && e.durationMs > 0 ? { durationMs: e.durationMs } : {}),
      ...(e.cleared ? { cleared: true } : {}) };
  }
  writeAll(all);
}

export function readResumeMs(
  id: string,
  season?: number,
  episode?: number,
): number {
  const all = readAll();
  return all[entryKey(id, season, episode)]?.ms ?? 0;
}

export function readResumeEntry(
  id: string,
  season?: number,
  episode?: number,
): { ms: number; t: number; durationMs?: number } | null {
  const all = readAll();
  const e = all[entryKey(id, season, episode)];
  return e && !e.cleared ? { ...e } : null;
}

/** Includes explicit removals, so delayed imports cannot resurrect them. */
export function resumeChangedAt(id: string, season?: number, episode?: number): number {
  return readAll()[entryKey(id, season, episode)]?.t ?? 0;
}

/** Clear only positions older than a title-level deletion from another device. */
export function clearTitleThrough(id: string, deletedAt: number): void {
  const all = readAll();
  for (const [key, entry] of Object.entries(all)) {
    if ((key === id || key.startsWith(id + "|s")) && entry.t <= deletedAt) {
      all[key] = { ms: 0, t: deletedAt, cleared: true };
    }
  }
  writeAll(all);
}

export function clearResume(id: string, season?: number, episode?: number): void {
  clearEpisodeResumes(id, [{ season, episode }]);
}

export function clearEpisodeResumes(id: string, episodes: { season?: number; episode?: number }[]): void {
  if (!episodes.length) return;
  const all = readAll();
  const now = Date.now();
  for (const [key, entry] of Object.entries(all)) {
    if (entry?.cleared && now - entry.t > 90 * 86_400_000) delete all[key];
  }
  for (const { season, episode } of episodes) {
    all[entryKey(id, season, episode)] = { ms: 0, t: now, cleared: true };
  }
  writeAll(all);
}

export function lastPlayedEpisode(
  seriesId: string,
): { season: number; episode: number; ms: number; t: number } | null {
  const all = readAll();
  const prefix = `${seriesId}|s`;
  let best: { season: number; episode: number; ms: number; t: number } | null = null;
  for (const [key, value] of Object.entries(all)) {
    if (!key.startsWith(prefix) || !value || value.cleared) continue;
    const m = key.match(/\|s(\d+)e(\d+)$/);
    if (!m) continue;
    const season = parseInt(m[1], 10);
    const episode = parseInt(m[2], 10);
    if (season < 0 || episode < 1 || value.ms < CONTINUITY_THRESHOLDS.STARTED_POSITION_MS) continue;
    if (!best || value.t > best.t) {
      best = { season, episode, ms: value.ms, t: value.t };
    }
  }
  return best;
}

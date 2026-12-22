import { viewingKey } from "@/lib/active-profile-id";
import { isActivityRecordingEnabled } from "@/lib/luma/activity-privacy";
import { clearDialogueAnchors, forgetTitleAnchors, normalizeDialogueText, type ChapterLike, type SubtitleCueLike } from "./scene-align";

const STORAGE_KEY = "vayra.scene-memory.v1";
const MAX_WORKS = 24;
const MAX_CUES_PER_WORK = 120;

export type SceneMemoryCue = {
  s: number;
  t: string;
};

export type SceneMemoryEntry = {
  verifiedIntervals: true;
  key: string;
  metaId: string;
  type: "movie" | "series";
  title: string;
  poster?: string;
  season?: number;
  episode?: number;
  maxWatchedSec: number;
  updatedAt: number;
  cues: SceneMemoryCue[];
};

export type SceneMemoryHit = {
  key: string;
  metaId: string;
  type: "movie" | "series";
  title: string;
  poster?: string;
  season?: number;
  episode?: number;
  timestampSec: number;
  snippet: string;
  score: number;
  updatedAt: number;
};

function workKey(metaId: string, season?: number, episode?: number): string {
  return typeof season === "number" && typeof episode === "number"
    ? `${metaId}|s${season}e${episode}`
    : metaId;
}

function readEntries(): SceneMemoryEntry[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(viewingKey(STORAGE_KEY));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    // Old indexes included skipped scenes. Only expose observed intervals.
    return Array.isArray(parsed) ? parsed.filter((e) => e?.verifiedIntervals === true && Array.isArray(e.cues)) : [];
  } catch {
    return [];
  }
}

function writeEntries(entries: SceneMemoryEntry[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(viewingKey(STORAGE_KEY), JSON.stringify(entries.slice(0, MAX_WORKS)));
  } catch {
    /* quota ignored */
  }
}

export function listSceneMemoryEntries(): SceneMemoryEntry[] {
  return readEntries();
}

export function removeTitleScenes(metaId: string): void {
  forgetTitleAnchors(metaId);
  const rows = readEntries();
  if (rows.some((e) => e.metaId === metaId)) writeEntries(rows.filter((e) => e.metaId !== metaId));
}

export function clearSceneMemory(): void {
  clearDialogueAnchors();
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(viewingKey(STORAGE_KEY));
  } catch {
    /* noop */
  }
}

/**
 * A cursor alone is not evidence that the viewer saw earlier dialogue.
 * Never stores unseen dialogue (anti-spoiler boundary) and never writes in Private Mode.
 */
export function indexWatchedCues(input: {
  metaId: string;
  type: "movie" | "series";
  title: string;
  poster?: string;
  season?: number;
  episode?: number;
  watchedFromSec?: number;
  maxWatchedSec: number;
  cues: readonly SubtitleCueLike[];
  chapters?: readonly ChapterLike[];
  now?: number;
}): number {
  if (!isActivityRecordingEnabled()) return 0;
  if (!input.metaId || !Number.isFinite(input.maxWatchedSec) || input.maxWatchedSec < 5) return 0;

  const limit = input.maxWatchedSec;
  const from = input.watchedFromSec ?? limit;
  if (!Number.isFinite(from) || from < 0 || from > limit) return 0;
  const collected: SceneMemoryCue[] = [];

  for (const ch of input.chapters ?? []) {
    if (!Number.isFinite(ch.startSec) || ch.startSec < from || ch.startSec > limit) continue;
    const text = (ch.title ?? "").replace(/\s+/g, " ").trim();
    if (text.length >= 4) {
      collected.push({ s: Math.max(0, Math.floor(ch.startSec)), t: text.slice(0, 140) });
    }
  }

  let lastKeptSec = -20;
  for (const cue of input.cues) {
    // Hard anti-spoiler boundary: never index cues beyond what was already watched.
    if (!Number.isFinite(cue.start) || cue.start < from || cue.start > limit) continue;
    const cleaned = cue.text
      .replace(/\{[^}]*\}/g, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned.length < 10) continue;
    if (cue.start - lastKeptSec < 6 && cleaned.length < 28) continue;
    lastKeptSec = cue.start;
    collected.push({ s: Math.max(0, Math.floor(cue.start)), t: cleaned.slice(0, 160) });
  }

  if (collected.length === 0) return 0;

  const key = workKey(input.metaId, input.season, input.episode);
  const previous = readEntries();
  const prior = previous.find((e) => e.key === key);
  const unique = new Map((prior?.cues ?? []).map((cue) => [cue.s, cue]));
  for (const cue of collected) unique.set(cue.s, cue);
  const combined = [...unique.values()].sort((a, b) => a.s - b.s);

  // Keep evenly distributed cues if a long movie exceeds MAX_CUES_PER_WORK.
  const bounded =
    combined.length <= MAX_CUES_PER_WORK
      ? combined
      : Array.from({ length: MAX_CUES_PER_WORK }, (_, i) =>
          combined[Math.round(i * (combined.length - 1) / (MAX_CUES_PER_WORK - 1))]);
  const existing = previous.filter((e) => e.key !== key);
  const entry: SceneMemoryEntry = {
    verifiedIntervals: true,
    key,
    metaId: input.metaId,
    type: input.type,
    title: input.title,
    poster: input.poster,
    season: input.season,
    episode: input.episode,
    maxWatchedSec: Math.max(prior?.maxWatchedSec ?? 0, limit),
    updatedAt: input.now ?? Date.now(),
    cues: bounded,
  };
  writeEntries([entry, ...existing].slice(0, MAX_WORKS));
  return bounded.length;
}

const STOP_WORDS = new Set([
  "les", "des", "une", "dans", "avec", "pour", "sur", "par", "que", "qui", "quoi",
  "hier", "scene", "scenes", "passage", "moment", "retrouve", "trouve", "chercher",
  "regardee", "regarde", "vu", "vue", "personnage", "principal", "discutait", "parlait",
  "the", "and", "that", "this", "with", "from", "where", "when", "find", "scene",
  "watched", "yesterday", "character", "talking", "about", "into", "over",
]);

export function extractSceneQueryTerms(rawQuery: string): string[] {
  const clean = normalizeDialogueText(rawQuery);
  if (!clean) return [];
  const words = clean.split(" ").filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  if (words.length > 0) return [...new Set(words)];
  return clean.split(" ").filter((w) => w.length >= 2);
}

/**
 * Searches across previously watched scenes (subtitles & chapters) by keywords.
 */
export function searchWatchedScenes(
  query: string,
  opts: { limit?: number; metaId?: string } = {},
): SceneMemoryHit[] {
  if (!isActivityRecordingEnabled()) return [];
  const terms = extractSceneQueryTerms(query);
  if (terms.length === 0) return [];
  const limit = Math.max(1, Math.min(20, opts.limit ?? 8));
  const entries = readEntries();
  const hits: SceneMemoryHit[] = [];

  for (const entry of entries) {
    if (opts.metaId && entry.metaId !== opts.metaId) continue;
    const normTitle = normalizeDialogueText(entry.title);
    let bestForEntry: SceneMemoryHit | null = null;

    for (const cue of entry.cues) {
      const normCue = normalizeDialogueText(cue.t);
      if (!normCue) continue;
      let matchedTerms = 0;
      let exactWordHits = 0;
      for (const term of terms) {
        if (normCue.includes(term)) {
          matchedTerms += 1;
          if (new RegExp(`\\b${term}\\b`).test(normCue)) exactWordHits += 1;
        }
      }
      if (matchedTerms === 0) continue;

      const titleBoost = terms.some((t) => normTitle.includes(t)) ? 0.15 : 0;
      const score = matchedTerms / terms.length + exactWordHits * 0.12 + titleBoost;
      if (!bestForEntry || score > bestForEntry.score) {
        bestForEntry = {
          key: `${entry.key}@${cue.s}`,
          metaId: entry.metaId,
          type: entry.type,
          title: entry.title,
          poster: entry.poster,
          season: entry.season,
          episode: entry.episode,
          timestampSec: cue.s,
          snippet: cue.t,
          score: Math.round(score * 100) / 100,
          updatedAt: entry.updatedAt,
        };
      }
    }

    if (bestForEntry) hits.push(bestForEntry);
  }

  hits.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.updatedAt - a.updatedAt;
  });

  return hits.slice(0, limit);
}

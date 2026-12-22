import { viewingKey } from "@/lib/active-profile-id";
import { isActivityRecordingEnabled } from "@/lib/luma/activity-privacy";
import { normalizeDialogueText, type ChapterLike, type SubtitleCueLike } from "./scene-align";

const STORAGE_KEY = "vayra.scene-memory.v1";
const MAX_WORKS = 24;
const MAX_CUES_PER_WORK = 120;

export type SceneMemoryCue = {
  s: number;
  t: string;
};

export type SceneMemoryEntry = {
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
    return Array.isArray(parsed) ? (parsed as SceneMemoryEntry[]) : [];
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

export function clearSceneMemory(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(viewingKey(STORAGE_KEY));
  } catch {
    /* noop */
  }
}

/**
 * Indexes subtitle cues and chapter titles strictly up to `maxWatchedSec`.
 * Never stores unseen dialogue (anti-spoiler boundary) and never writes in Private Mode.
 */
export function indexWatchedCues(input: {
  metaId: string;
  type: "movie" | "series";
  title: string;
  poster?: string;
  season?: number;
  episode?: number;
  maxWatchedSec: number;
  cues: readonly SubtitleCueLike[];
  chapters?: readonly ChapterLike[];
  now?: number;
}): number {
  if (!isActivityRecordingEnabled()) return 0;
  if (!input.metaId || !Number.isFinite(input.maxWatchedSec) || input.maxWatchedSec < 5) return 0;

  const limit = Math.floor(input.maxWatchedSec);
  const collected: SceneMemoryCue[] = [];

  for (const ch of input.chapters ?? []) {
    if (!Number.isFinite(ch.startSec) || ch.startSec > limit) continue;
    const text = (ch.title ?? "").replace(/\s+/g, " ").trim();
    if (text.length >= 4) {
      collected.push({ s: Math.max(0, Math.floor(ch.startSec)), t: text.slice(0, 140) });
    }
  }

  let lastKeptSec = -20;
  for (const cue of input.cues) {
    // Hard anti-spoiler boundary: never index cues beyond what was already watched.
    if (!Number.isFinite(cue.start) || cue.start > limit) continue;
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

  // Keep evenly distributed cues if a long movie exceeds MAX_CUES_PER_WORK.
  const bounded =
    collected.length <= MAX_CUES_PER_WORK
      ? collected
      : collected.filter((_, idx) => idx % Math.ceil(collected.length / MAX_CUES_PER_WORK) === 0).slice(0, MAX_CUES_PER_WORK);

  const key = workKey(input.metaId, input.season, input.episode);
  const existing = readEntries().filter((e) => e.key !== key);
  const entry: SceneMemoryEntry = {
    key,
    metaId: input.metaId,
    type: input.type,
    title: input.title,
    poster: input.poster,
    season: input.season,
    episode: input.episode,
    maxWatchedSec: limit,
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

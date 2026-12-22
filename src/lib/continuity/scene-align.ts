import { activeProfileId } from "@/lib/active-profile-id";
import { registerProfileCacheReset } from "@/lib/profile-reset";

export type SubtitleCueLike = {
  start: number;
  end: number;
  text: string;
};

export type ChapterLike = {
  startSec: number;
  title?: string;
};

export type DialogueAnchor = {
  sourceUrl?: string;
  positionSec: number;
  durationSec?: number;
  cueText: string;
  contextLines: string[];
  chapterTitle?: string;
  capturedAt: number;
};

export type SceneAlignmentResult =
  | {
      matched: true;
      targetSec: number;
      deltaSec: number;
      confidence: number;
      method: "dialogue" | "chapter";
      matchedLine: string;
    }
  | {
      matched: false;
      fallbackSec: number;
      confidence: number;
      reason: "no_anchor" | "no_target_cues" | "low_confidence";
    };

const ANCHOR_STORE_MAX = 40;
const anchorMemory = new Map<string, DialogueAnchor>();

export function sceneAnchorKey(metaId: string, season?: number, episode?: number): string {
  const title = JSON.stringify([activeProfileId(), metaId]);
  return typeof season === "number" && typeof episode === "number"
    ? `${title}|s${season}e${episode}`
    : title;
}

export function rememberDialogueAnchor(key: string, anchor: DialogueAnchor): void {
  if (!key || !anchor.cueText.trim()) return;
  anchorMemory.delete(key);
  anchorMemory.set(key, anchor);
  if (anchorMemory.size > ANCHOR_STORE_MAX) {
    const oldest = anchorMemory.keys().next().value;
    if (oldest) anchorMemory.delete(oldest);
  }
}

export function readDialogueAnchor(key: string): DialogueAnchor | null {
  return anchorMemory.get(key) ?? null;
}

export function clearDialogueAnchors(): void {
  anchorMemory.clear();
}

registerProfileCacheReset(clearDialogueAnchors);

export function forgetTitleAnchors(metaId: string): void {
  const title = sceneAnchorKey(metaId);
  for (const key of anchorMemory.keys()) {
    if (key === title || key.startsWith(title + "|s")) anchorMemory.delete(key);
  }
}

export function normalizeDialogueText(raw: string): string {
  return raw
    .replace(/\{[^}]*\}/g, " ")
    .replace(/<[^>]+>/g, " ")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(text: string): Set<string> {
  const clean = normalizeDialogueText(text);
  if (!clean) return new Set();
  const words = clean.split(" ").filter((w) => w.length >= 2);
  return new Set(words);
}

function trigrams(text: string): Set<string> {
  const clean = normalizeDialogueText(text);
  const out = new Set<string>();
  if (clean.length < 3) {
    if (clean) out.add(clean);
    return out;
  }
  for (let i = 0; i <= clean.length - 3; i += 1) {
    out.add(clean.slice(i, i + 3));
  }
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const item of a) {
    if (b.has(item)) inter += 1;
  }
  const union = a.size + b.size - inter;
  return union > 0 ? inter / union : 0;
}

function lineSimilarity(a: string, b: string): number {
  const na = normalizeDialogueText(a);
  const nb = normalizeDialogueText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.length >= 10 && nb.length >= 10 && (na.includes(nb) || nb.includes(na))) {
    const ratio = Math.min(na.length, nb.length) / Math.max(na.length, nb.length);
    return Math.max(0.78, ratio);
  }
  const wordScore = jaccard(tokenize(na), tokenize(nb));
  const triScore = jaccard(trigrams(na), trigrams(nb));
  return wordScore * 0.65 + triScore * 0.35;
}

/**
 * Captures a dialogue + optional chapter anchor around `positionSec` so that if
 * the viewer later switches to another cut/edition/source, VAYRA can locate the
 * equivalent narrative scene rather than seeking blindly by raw timestamp.
 */
export function captureDialogueAnchor(
  cues: readonly SubtitleCueLike[],
  positionSec: number,
  opts: { durationSec?: number; chapterTitle?: string; sourceUrl?: string } = {},
): DialogueAnchor | null {
  if (!Number.isFinite(positionSec) || positionSec < 0) return null;
  let bestIdx = -1;
  let bestDist = Infinity;

  for (let i = 0; i < cues.length; i += 1) {
    const c = cues[i];
    if (!normalizeDialogueText(c.text)) continue;
    if (positionSec >= c.start && positionSec <= c.end) {
      bestIdx = i;
      bestDist = 0;
      break;
    }
    const dist = Math.min(Math.abs(positionSec - c.start), Math.abs(positionSec - c.end));
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }

  if (bestIdx === -1 || bestDist > 25) {
    if (opts.chapterTitle?.trim()) {
      return {
        sourceUrl: opts.sourceUrl,
        positionSec,
        durationSec: opts.durationSec,
        cueText: "",
        contextLines: [],
        chapterTitle: opts.chapterTitle.trim(),
        capturedAt: Date.now(),
      };
    }
    return null;
  }

  const cue = cues[bestIdx];
  const contextLines: string[] = [];
  for (let i = Math.max(0, bestIdx - 1); i <= Math.min(cues.length - 1, bestIdx + 1); i += 1) {
    if (i === bestIdx) continue;
    const clean = cues[i].text.trim();
    if (clean) contextLines.push(clean);
  }

  return {
    sourceUrl: opts.sourceUrl,
    positionSec,
    durationSec: opts.durationSec,
    cueText: cue.text.trim(),
    contextLines,
    chapterTitle: opts.chapterTitle?.trim() || undefined,
    capturedAt: Date.now(),
  };
}

/**
 * Aligns a previously captured `DialogueAnchor` onto a new source's subtitles
 * (or chapters as fallback) to find the equivalent scene in an alternate cut.
 */
export function alignSceneByDialogue(
  anchor: DialogueAnchor | null,
  targetCues: readonly SubtitleCueLike[],
  opts: {
    targetChapters?: readonly ChapterLike[];
    searchWindowSec?: number;
    minConfidence?: number;
  } = {},
): SceneAlignmentResult {
  if (!anchor) {
    return { matched: false, fallbackSec: 0, confidence: 0, reason: "no_anchor" };
  }
  const minConfidence = opts.minConfidence ?? 0.45;
  const windowSec = opts.searchWindowSec ?? 240;
  const anchorContext = [anchor.cueText, ...anchor.contextLines].filter(Boolean).join(" ");

  const scoreIndices = (indices: number[]) => {
    let bestScore = 0;
    let bestCueIdx = -1;
    for (const i of indices) {
      const cue = targetCues[i];
      if (!cue?.text) continue;
      const direct = lineSimilarity(anchor.cueText, cue.text);
      const neighborhood = [
        targetCues[i - 1]?.text ?? "",
        cue.text,
        targetCues[i + 1]?.text ?? "",
      ]
        .filter(Boolean)
        .join(" ");
      const ctx = anchorContext ? lineSimilarity(anchorContext, neighborhood) : direct;
      // Small proximity preference (up to 0.04) breaks ties on repeated short phrases.
      const timeGap = Math.abs(cue.start - anchor.positionSec);
      const proximityBonus = Math.max(0, 1 - timeGap / 1800) * 0.04;
      const score = Math.min(1, direct * 0.68 + ctx * 0.32 + proximityBonus);
      if (score > bestScore) {
        bestScore = score;
        bestCueIdx = i;
      }
    }
    return { bestScore, bestCueIdx };
  };

  if (anchor.cueText && targetCues.length > 0) {
    const windowIndices: number[] = [];
    const allIndices: number[] = [];
    for (let i = 0; i < targetCues.length; i += 1) {
      allIndices.push(i);
      if (Math.abs(targetCues[i].start - anchor.positionSec) <= windowSec) {
        windowIndices.push(i);
      }
    }

    let best = scoreIndices(windowIndices);
    if (best.bestScore < 0.58) {
      const full = scoreIndices(allIndices);
      if (full.bestScore > best.bestScore) best = full;
    }

    if (best.bestCueIdx >= 0 && best.bestScore >= minConfidence) {
      const matched = targetCues[best.bestCueIdx];
      const targetSec = Math.max(0, Math.floor(matched.start));
      return {
        matched: true,
        targetSec,
        deltaSec: Math.round(targetSec - anchor.positionSec),
        confidence: Math.round(best.bestScore * 100) / 100,
        method: "dialogue",
        matchedLine: matched.text.trim(),
      };
    }
  }

  // Fallback: chapter-title matching when subtitle tracks are unavailable or too divergent.
  if (anchor.chapterTitle && opts.targetChapters && opts.targetChapters.length > 0) {
    let bestScore = 0;
    let bestChapter: ChapterLike | null = null;
    for (const ch of opts.targetChapters) {
      if (!ch.title) continue;
      const score = lineSimilarity(anchor.chapterTitle, ch.title);
      if (score > bestScore) {
        bestScore = score;
        bestChapter = ch;
      }
    }
    if (bestChapter && bestScore >= 0.6) {
      const targetSec = Math.max(0, Math.floor(bestChapter.startSec));
      return {
        matched: true,
        targetSec,
        deltaSec: Math.round(targetSec - anchor.positionSec),
        confidence: Math.round(bestScore * 100) / 100,
        method: "chapter",
        matchedLine: bestChapter.title ?? "",
      };
    }
  }

  return {
    matched: false,
    fallbackSec: anchor.positionSec,
    confidence: 0,
    reason: targetCues.length === 0 ? "no_target_cues" : "low_confidence",
  };
}

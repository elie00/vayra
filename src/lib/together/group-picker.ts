import type { Meta } from "@/lib/cinemeta";

export type ParticipantTaste = {
  id: string;
  name: string;
  likedGenres: string[];
  /** Private vetoes — silently enforced, NEVER surfaced in results. */
  excludedGenres?: string[];
  /** Private title vetoes — silently enforced, NEVER surfaced in results. */
  excludedIds?: string[];
  maxMinutes?: number | null;
  preferredLanguages?: string[];
  unwatchedOnly?: boolean;
};

export type GroupCandidateInput = {
  meta: Meta;
  runtimeMin?: number | null;
  watchedByIds?: readonly string[];
  rating?: number | null;
};

export type GroupPickCandidate = {
  meta: Meta;
  sharedGenres: string[];
  runtimeMin: number | null;
  matchScore: number;
};

export type GroupPickResult = {
  picks: GroupPickCandidate[];
  effectiveMaxMinutes: number | null;
  participantCount: number;
  eligibleCount: number;
};

function norm(value: string): string {
  return value.trim().toLowerCase();
}

function normLang(value?: string): string {
  return (value ?? "").trim().toLowerCase().slice(0, 2);
}

function parseRuntimeMin(meta: Meta, explicit?: number | null): number | null {
  if (typeof explicit === "number" && Number.isFinite(explicit) && explicit > 0) {
    return Math.round(explicit);
  }
  const raw = meta.runtime ?? "";
  const m = raw.match(/(\d{1,3})\s*(?:m|min)/i);
  if (m) {
    const n = parseInt(m[1], 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

/**
 * Blind consensus engine ("Que regarde-t-on ensemble ?"):
 * Intersects every participant's genre preferences, language preferences, and
 * time budget while silently filtering out every private exclusion/veto so
 * individual refusals are NEVER exposed.
 */
export function pickGroupRecommendations(
  participants: readonly ParticipantTaste[],
  catalog: readonly GroupCandidateInput[],
  opts: { limit?: number } = {},
): GroupPickResult {
  const limit = Math.max(1, Math.min(6, opts.limit ?? 3));
  if (participants.length === 0 || catalog.length === 0) {
    return { picks: [], effectiveMaxMinutes: null, participantCount: participants.length, eligibleCount: 0 };
  }

  // Strict blind union of private vetoes (never leaked in output).
  const blockedIds = new Set<string>();
  const blockedGenres = new Set<string>();
  let effectiveMaxMinutes: number | null = null;
  let requireUnwatched = false;

  for (const p of participants) {
    for (const id of p.excludedIds ?? []) {
      if (id) blockedIds.add(id);
    }
    for (const g of p.excludedGenres ?? []) {
      const ng = norm(g);
      if (ng) blockedGenres.add(ng);
    }
    if (typeof p.maxMinutes === "number" && Number.isFinite(p.maxMinutes) && p.maxMinutes > 0) {
      const rounded = Math.round(p.maxMinutes);
      effectiveMaxMinutes =
        effectiveMaxMinutes == null ? rounded : Math.min(effectiveMaxMinutes, rounded);
    }
    if (p.unwatchedOnly) requireUnwatched = true;
  }

  const participantLangSets = participants
    .map((p) => new Set((p.preferredLanguages ?? []).map(normLang).filter(Boolean)))
    .filter((s) => s.size > 0);

  const participantGenreSets = participants.map(
    (p) => new Set(p.likedGenres.map(norm).filter(Boolean)),
  );

  const seenIds = new Set<string>();
  const scored: Array<{ candidate: GroupPickCandidate; fairness: number; rating: number; idx: number }> = [];

  for (let idx = 0; idx < catalog.length; idx += 1) {
    const item = catalog[idx];
    const id = item.meta.id;
    if (!id || seenIds.has(id) || blockedIds.has(id)) continue;
    seenIds.add(id);

    const itemGenres = (item.meta.genres ?? []).map((g) => ({ raw: g, key: norm(g) }));
    if (itemGenres.some((g) => blockedGenres.has(g.key))) continue;

    const runtimeMin = parseRuntimeMin(item.meta, item.runtimeMin);
    if (effectiveMaxMinutes != null && runtimeMin != null && runtimeMin > effectiveMaxMinutes) {
      continue;
    }

    if (requireUnwatched && item.watchedByIds && item.watchedByIds.length > 0) {
      const anyParticipantWatched = participants.some((p) => item.watchedByIds!.includes(p.id));
      if (anyParticipantWatched) continue;
    }

    const lang = normLang(item.meta.originalLanguage);
    let langScore = 0;
    if (participantLangSets.length > 0 && lang) {
      const matches = participantLangSets.filter((set) => set.has(lang)).length;
      langScore = (matches / participantLangSets.length) * 2;
    }

    let satisfiedParticipants = 0;
    let totalGenreHits = 0;
    const sharedGenreSet = new Set<string>();
    const activeGenreLists = participantGenreSets.filter((s) => s.size > 0);

    for (const pSet of activeGenreLists) {
      let hits = 0;
      for (const g of itemGenres) {
        if (pSet.has(g.key)) {
          hits += 1;
          sharedGenreSet.add(g.raw);
        }
      }
      if (hits > 0) {
        satisfiedParticipants += 1;
        totalGenreHits += hits;
      }
    }

    const fairness =
      activeGenreLists.length > 0 ? satisfiedParticipants / activeGenreLists.length : 0.5;
    const ratingVal =
      typeof item.rating === "number" && Number.isFinite(item.rating)
        ? item.rating
        : item.meta.imdbRating
          ? parseFloat(item.meta.imdbRating) || 0
          : item.meta.tmdbScore ?? 0;

    // Fairness dominates so consensus choices beat single-person favorites.
    const matchScore =
      Math.round((fairness * 60 + Math.min(20, totalGenreHits * 5) + langScore * 5 + Math.min(10, ratingVal)) * 10) /
      10;

    scored.push({
      candidate: {
        meta: item.meta,
        sharedGenres: [...sharedGenreSet],
        runtimeMin,
        matchScore,
      },
      fairness,
      rating: ratingVal,
      idx,
    });
  }

  scored.sort((a, b) => {
    if (b.fairness !== a.fairness) return b.fairness - a.fairness;
    if (b.candidate.matchScore !== a.candidate.matchScore) {
      return b.candidate.matchScore - a.candidate.matchScore;
    }
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.idx - b.idx;
  });

  return {
    picks: scored.slice(0, limit).map((s) => s.candidate),
    effectiveMaxMinutes,
    participantCount: participants.length,
    eligibleCount: scored.length,
  };
}

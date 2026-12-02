import type { DebridSlug, RankedPicker, ScoredStream, Tier } from "../types";
import { hasUncachedMarker } from "../cached";

export function rankAndPick(
  scored: ScoredStream[],
  activeDebrids: DebridSlug[],
  preferAac = false,
  respectAddonOrder = false,
): RankedPicker {
  const isCached = (s: ScoredStream): boolean => {
    if (s.url != null && !hasUncachedMarker(s)) return true;
    for (let i = 0; i < activeDebrids.length; i++) {
      if (s.cached[activeDebrids[i]] === true) return true;
    }
    return false;
  };

  const cmpAsc = (x: number, y: number): number => {
    const sx = Number.isFinite(x) ? x : Number.MAX_SAFE_INTEGER;
    const sy = Number.isFinite(y) ? y : Number.MAX_SAFE_INTEGER;
    return sx < sy ? -1 : sx > sy ? 1 : 0;
  };
  const cmpScoreDesc = (x: number, y: number): number => {
    const fx = Number.isFinite(x) ? x : Number.NEGATIVE_INFINITY;
    const fy = Number.isFinite(y) ? y : Number.NEGATIVE_INFINITY;
    return fy < fx ? -1 : fy > fx ? 1 : 0;
  };
  const pri = (s: ScoredStream) => s.addonPriority ?? Number.MAX_SAFE_INTEGER;
  const ret = (s: ScoredStream) => s.addonReturnIdx ?? Number.MAX_SAFE_INTEGER;
  const all = scored
    .slice()
    .sort((a, b) =>
      respectAddonOrder
        ? cmpAsc(pri(a), pri(b)) || cmpAsc(ret(a), ret(b)) || cmpScoreDesc(a.score, b.score)
        : cmpScoreDesc(a.score, b.score),
    );

  const byTier: Partial<Record<Tier, ScoredStream>> = {};
  const uncachedByTier: Partial<Record<Tier, ScoredStream>> = {};
  let primary: ScoredStream | null = null;
  let primaryAac: ScoredStream | null = null;

  for (let i = 0; i < all.length; i++) {
    const s = all[i];
    const cached = isCached(s);
    if (cached) {
      if (primary === null) primary = s;
      if (preferAac && primaryAac === null && s.audio?.codec === "AAC") primaryAac = s;
      if (!byTier[s.tier]) byTier[s.tier] = s;
    } else if (!uncachedByTier[s.tier]) {
      uncachedByTier[s.tier] = s;
    }
  }
  for (const tier of Object.keys(uncachedByTier) as Tier[]) {
    if (!byTier[tier]) byTier[tier] = uncachedByTier[tier];
  }

  if (preferAac && primary && primaryAac) {
    primary = primaryAac;
  }

  return { primary, byTier, all };
}

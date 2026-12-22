import type { Meta } from "@/lib/cinemeta";
import type { FeedItem } from "@/lib/feed";
import { getStore } from "@/lib/discover/store";
import { findPersonIdByName } from "@/lib/discover/person-labels";
import { loadStoredSettings } from "@/lib/settings/load";
import { localeWeights } from "./locale";

type Affinity = ReturnType<typeof getStore>["affinity"];
type Locale = ReturnType<typeof localeWeights>;

function decadeOf(year?: string): string | undefined {
  if (!year) return undefined;
  const y = parseInt(year.slice(0, 4), 10);
  if (!Number.isFinite(y)) return undefined;
  return `${Math.floor(y / 10) * 10}s`;
}

function maxAbs(map: Record<string | number, number>): number {
  let max = 0;
  for (const v of Object.values(map)) {
    const a = Math.abs(v);
    if (a > max) max = a;
  }
  return max;
}

function collectPersonIds(explicit?: number[], names?: string[]): number[] {
  const seen = new Set<number>();
  for (const id of explicit ?? []) {
    if (Number.isFinite(id)) seen.add(id);
  }
  for (const name of names ?? []) {
    const id = findPersonIdByName(name);
    if (id != null) seen.add(id);
  }
  return [...seen];
}

function peopleScore(meta: Meta, affinity: Affinity): number {
  const linkCast: string[] = [];
  const linkDirectors: string[] = [];
  for (const link of meta.links ?? []) {
    const cat = link.category?.toLowerCase();
    if (cat === "cast" && link.name) linkCast.push(link.name);
    else if ((cat === "director" || cat === "directors") && link.name) linkDirectors.push(link.name);
  }
  const castIds = collectPersonIds(meta.castIds, [...(meta.cast ?? []), ...linkCast]);
  const directorIds = collectPersonIds(meta.directorIds, [...(meta.director ?? []), ...linkDirectors]);
  const creatorIds = collectPersonIds(meta.creatorIds);

  let total = 0;
  if (castIds.length > 0) {
    const castMax = maxAbs(affinity.cast) || 1;
    let sum = 0;
    for (const id of castIds) sum += affinity.cast[id] ?? 0;
    total += (sum / Math.sqrt(castIds.length) / castMax) * 2.5;
  }
  if (directorIds.length > 0) {
    const dirMax = maxAbs(affinity.directors) || 1;
    for (const id of directorIds) {
      const w = affinity.directors[id] ?? 0;
      if (w !== 0) total += (w / dirMax) * 3.5;
    }
  }
  if (creatorIds.length > 0) {
    const creatorMax = maxAbs(affinity.creators) || 1;
    for (const id of creatorIds) {
      const w = affinity.creators[id] ?? 0;
      if (w !== 0) total += (w / creatorMax) * 3.5;
    }
  }
  return total;
}

function localeScore(meta: Meta, locale: Locale, affinity: Affinity): number {
  if (locale.penalty === 0) return 0;
  const code = meta.originalLanguage?.trim().toLowerCase().slice(0, 2);
  if (!code || locale.codes.has(code)) return 0;
  const langMax = maxAbs(affinity.languages) || 1;
  const liked = Math.max(0, (affinity.languages[code] ?? 0) / langMax);
  return -locale.penalty * (1 - liked);
}

function scoreItem(item: FeedItem, affinity: Affinity, locale: Locale): number {
  let score = localeScore(item.meta, locale, affinity);
  if (affinity.totalEvents === 0) return score;
  const genreMax = maxAbs(affinity.genres) || 1;
  for (const g of item.meta.genres ?? []) {
    const w = affinity.genres[g] ?? 0;
    if (w !== 0) score += (w / genreMax) * 4;
  }
  const decade = decadeOf(item.meta.releaseInfo);
  if (decade) {
    const decadeMax = maxAbs(affinity.decades) || 1;
    const w = affinity.decades[decade] ?? 0;
    if (w !== 0) score += (w / decadeMax) * 1.5;
  }
  const lang = item.meta.originalLanguage?.trim().toLowerCase().slice(0, 2);
  if (lang) {
    const langMax = maxAbs(affinity.languages) || 1;
    const w = affinity.languages[lang] ?? 0;
    if (w > 0) score += (w / langMax) * 1.0;
  }
  score += peopleScore(item.meta, affinity);
  return score;
}

export function rankByAffinity(items: FeedItem[]): FeedItem[] {
  const { affinity } = getStore();
  const locale = localeWeights(loadStoredSettings());
  if (affinity.totalEvents < 1 && locale.penalty === 0) return items;
  const scored = items.map((item, idx) => ({
    item,
    score: scoreItem(item, affinity, locale),
    idx,
  }));
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.idx - b.idx;
  });
  return scored.map((s) => s.item);
}

export function rankMetasByAffinity(metas: Meta[]): Meta[] {
  const wrapped: FeedItem[] = metas.map((m) => ({ meta: m, tag: "", category: "" }));
  const ranked = rankByAffinity(wrapped);
  return ranked.map((w) => w.meta);
}

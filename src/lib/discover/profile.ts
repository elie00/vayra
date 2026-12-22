import type { Meta } from "../cinemeta";
import { findPersonIdByName, setPersonLabels } from "../feed/daily-rows-people";
import type { TmdbDetail } from "../providers/tmdb";
import type { ProfileSnapshot } from "./types";

function collectIds(explicit?: number[], names?: string[]): number[] {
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

export function profileFromDetail(d: TmdbDetail): ProfileSnapshot {
  const castSlice = d.cast.slice(0, 5);
  const labels = new Map<number, string>();
  for (const person of [...castSlice, ...d.directors, ...d.creators]) {
    if (Number.isFinite(person.id) && person.name?.trim()) {
      labels.set(person.id, person.name.trim());
    }
  }
  if (labels.size > 0) setPersonLabels(labels);

  return {
    cast: castSlice.map((c) => c.id),
    directors: d.directors.map((p) => p.id),
    creators: d.creators.map((p) => p.id),
    genres: d.genres,
    keywords: d.keywords ?? [],
    decade: decadeOf(d.year),
    language: normLang(d.originalLanguage),
  };
}

export function profileFromMeta(m: Meta): ProfileSnapshot {
  const linkCast: string[] = [];
  const linkDirectors: string[] = [];
  for (const link of m.links ?? []) {
    const cat = link.category?.toLowerCase();
    if (cat === "cast" && link.name) linkCast.push(link.name);
    else if ((cat === "director" || cat === "directors") && link.name) linkDirectors.push(link.name);
  }
  return {
    cast: collectIds(m.castIds, [...(m.cast ?? []), ...linkCast]),
    directors: collectIds(m.directorIds, [...(m.director ?? []), ...linkDirectors]),
    creators: collectIds(m.creatorIds),
    genres: m.genres ?? [],
    keywords: [],
    decade: decadeOf(m.releaseInfo),
    language: normLang(m.originalLanguage),
  };
}

export function decadeOf(year?: string): string | undefined {
  if (!year) return undefined;
  const y = parseInt(year.slice(0, 4), 10);
  if (!Number.isFinite(y)) return undefined;
  return `${Math.floor(y / 10) * 10}s`;
}

function normLang(code?: string): string | undefined {
  if (!code) return undefined;
  const c = code.trim().toLowerCase();
  return c.length >= 2 ? c.slice(0, 2) : undefined;
}

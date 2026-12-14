import { useEffect, useState } from "react";
import { fetchAnilistTopAnime, fetchAnilistTrendingAnime } from "@/lib/anilist/browse";
import type { Meta } from "@/lib/cinemeta";
import { setItemWithRecovery } from "@/lib/storage-recovery";

type BrowseKey = "top" | "trending";
type StoredEntry = { metas: Meta[]; t: number };

const STORAGE_KEY = "vayra.anilist.browse.v1";
const FRESH_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_STALE_MS = 48 * 60 * 60 * 1000;

const cache: Partial<Record<BrowseKey, StoredEntry>> = {};
const inflight: Partial<Record<BrowseKey, Promise<Meta[]>>> = {};
let hydrated = false;

function ensureHydrated(): void {
  if (hydrated) return;
  hydrated = true;
  if (typeof localStorage === "undefined") return;
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<
      Record<BrowseKey, StoredEntry>
    >;
    const now = Date.now();
    for (const k of ["top", "trending"] as const) {
      const e = raw?.[k];
      if (e && Array.isArray(e.metas) && typeof e.t === "number" && now - e.t < MAX_STALE_MS) {
        cache[k] = e;
      }
    }
  } catch {
    /* ignore corrupt browse cache */
  }
}

function persistBrowseCache(): void {
  if (typeof localStorage === "undefined") return;
  const now = Date.now();
  const out: Partial<Record<BrowseKey, StoredEntry>> = {};
  for (const k of ["top", "trending"] as const) {
    const e = cache[k];
    if (e && now - e.t < MAX_STALE_MS) out[k] = e;
  }
  setItemWithRecovery(STORAGE_KEY, JSON.stringify(out));
}

export function peekAnilistBrowse(key: BrowseKey): { metas: Meta[]; fresh: boolean } | null {
  ensureHydrated();
  const hit = cache[key];
  if (!hit) return null;
  const age = Date.now() - hit.t;
  if (age >= MAX_STALE_MS) {
    delete cache[key];
    return null;
  }
  return { metas: hit.metas, fresh: age < FRESH_TTL_MS };
}

export async function prefetchAnilistBrowse(key: BrowseKey): Promise<Meta[]> {
  const hit = peekAnilistBrowse(key);
  if (hit?.fresh) return hit.metas;
  if (!inflight[key]) {
    const fetcher = key === "top" ? fetchAnilistTopAnime(100) : fetchAnilistTrendingAnime(40);
    inflight[key] = fetcher
      .then((list) => {
        cache[key] = { metas: list, t: Date.now() };
        persistBrowseCache();
        return list;
      })
      .finally(() => {
        inflight[key] = undefined;
      });
  }
  return inflight[key]!;
}

function useBrowse(key: BrowseKey): Meta[] {
  const [metas, setMetas] = useState<Meta[]>(() => peekAnilistBrowse(key)?.metas ?? []);

  useEffect(() => {
    const hit = peekAnilistBrowse(key);
    if (hit) setMetas(hit.metas);
    if (hit?.fresh) return;
    let cancelled = false;
    prefetchAnilistBrowse(key)
      .then((list) => {
        if (!cancelled) setMetas(list);
      })
      .catch((e) => {
        console.error(`[useBrowse] Anilist ${key} fetch failed:`, e);
      });
    return () => {
      cancelled = true;
    };
  }, [key]);

  return metas;
}

export function useAnilistTop(): Meta[] {
  return useBrowse("top");
}

export function useAnilistTrending(): Meta[] {
  return useBrowse("trending");
}

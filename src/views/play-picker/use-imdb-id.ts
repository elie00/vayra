import { useEffect, useState } from "react";
import { narrowMediaType, isAddonNativeMeta, type Meta } from "@/lib/cinemeta";
import { animeKitsuMeta } from "@/lib/providers/anime-kitsu-addon";
import { kitsuToImdb } from "@/lib/providers/anime-mapping";
import { tmdbImdbCached, tmdbImdbId } from "@/lib/providers/tmdb";
import { cinemetaImdbFallback } from "./picker-utils";

export type ResolvedImdb = { id: string | null; verified: boolean };

const UNRESOLVED: ResolvedImdb = { id: null, verified: false };

function initialImdb(meta: Meta): ResolvedImdb {
  if (meta.id.startsWith("tt")) return { id: meta.id, verified: true };
  if (meta.id.startsWith("tmdb:")) {
    const cached = tmdbImdbCached(meta.id);
    if (cached) return { id: cached, verified: true };
  }
  return UNRESOLVED;
}

export function useImdbId(meta: Meta, tmdbKey: string | undefined): ResolvedImdb {
  const [resolved, setResolved] = useState<ResolvedImdb>(() => initialImdb(meta));
  useEffect(() => {
    let cancelled = false;
    const set = (r: ResolvedImdb) => {
      if (!cancelled) setResolved(r);
    };
    if (meta.id.startsWith("tt")) {
      set({ id: meta.id, verified: true });
      return;
    }
    if (meta.id.startsWith("tmdb:")) {
      const cached = tmdbImdbCached(meta.id);
      if (cached) {
        set({ id: cached, verified: true });
        return;
      }
    }
    if (meta.id.startsWith("kitsu:") || meta.id.startsWith("mal:")) {
      (async () => {
        const kitsuNum = meta.id.startsWith("kitsu:")
          ? parseInt(meta.id.slice("kitsu:".length), 10)
          : NaN;
        const [addonRes, fromXml] = await Promise.all([
          animeKitsuMeta(meta.id).catch(() => null),
          Number.isFinite(kitsuNum) ? kitsuToImdb(kitsuNum).catch(() => null) : Promise.resolve(null),
        ]);
        if (addonRes?.imdb_id) {
          set({ id: addonRes.imdb_id, verified: true });
          return;
        }
        set(fromXml ? { id: fromXml, verified: true } : UNRESOLVED);
      })();
      return () => {
        cancelled = true;
      };
    }
    if (isAddonNativeMeta(meta)) {
      set(UNRESOLVED);
      return;
    }
    (async () => {
      if (tmdbKey) {
        const id = await tmdbImdbId(tmdbKey, meta.id).catch(() => null);
        if (id) {
          set({ id, verified: true });
          return;
        }
      }
      const fallback = await cinemetaImdbFallback(
        meta.name,
        narrowMediaType(meta.type),
        meta.releaseInfo,
      ).catch(() => null);
      set(fallback ? { id: fallback, verified: false } : UNRESOLVED);
    })();
    return () => {
      cancelled = true;
    };
  }, [meta, tmdbKey]);
  return resolved;
}

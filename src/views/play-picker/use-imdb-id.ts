import { useEffect, useState } from "react";
import { narrowMediaType, isAddonNativeMeta, type Meta } from "@/lib/cinemeta";
import { animeKitsuMeta } from "@/lib/providers/anime-kitsu-addon";
import { externalToKitsu, kitsuToImdb } from "@/lib/providers/anime-mapping";
import { tmdbImdbCached, tmdbImdbId } from "@/lib/providers/tmdb";
import { cinemetaImdbFallback } from "./picker-utils";

export type ResolvedImdb = { id: string | null; verified: boolean; kitsuId?: string | null };

const UNRESOLVED: ResolvedImdb = { id: null, verified: false };

function initialImdb(meta: Meta): ResolvedImdb {
  if (meta.id.startsWith("tt")) return { id: meta.id, verified: true };
  if (meta.id.startsWith("tmdb:")) {
    const cached = tmdbImdbCached(meta.id);
    if (cached) return { id: cached, verified: true };
  }
  if (meta.id.startsWith("kitsu:")) return { id: null, verified: false, kitsuId: meta.id };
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
    if (/^(kitsu|mal|anilist|anidb):/.test(meta.id)) {
      (async () => {
        const [scheme, rawNum] = meta.id.split(":");
        const parsedNum = parseInt(rawNum ?? "", 10);
        const initialKitsuNum = scheme === "kitsu" ? parsedNum : NaN;
        const [addonRes, initialFromXml, mappedKitsuNum] = await Promise.all([
          animeKitsuMeta(meta.id).catch(() => null),
          Number.isFinite(initialKitsuNum) ? kitsuToImdb(initialKitsuNum).catch(() => null) : Promise.resolve(null),
          scheme !== "kitsu" && Number.isFinite(parsedNum)
            ? externalToKitsu(scheme, parsedNum).catch(() => null)
            : Promise.resolve(null),
        ]);
        const resolvedKitsuId =
          scheme === "kitsu"
            ? meta.id
            : addonRes?.id?.startsWith("kitsu:")
              ? addonRes.id
              : mappedKitsuNum != null
                ? `kitsu:${mappedKitsuNum}`
                : null;
        if (addonRes?.imdb_id) {
          set({ id: addonRes.imdb_id, verified: true, kitsuId: resolvedKitsuId });
          return;
        }
        if (initialFromXml) {
          set({ id: initialFromXml, verified: true, kitsuId: resolvedKitsuId });
          return;
        }
        if (resolvedKitsuId && scheme !== "kitsu") {
          const kNum = parseInt(resolvedKitsuId.slice("kitsu:".length), 10);
          const fallbackImdb = Number.isFinite(kNum) ? await kitsuToImdb(kNum).catch(() => null) : null;
          set(
            fallbackImdb
              ? { id: fallbackImdb, verified: true, kitsuId: resolvedKitsuId }
              : { id: null, verified: false, kitsuId: resolvedKitsuId },
          );
          return;
        }
        set({ id: null, verified: false, kitsuId: resolvedKitsuId });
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

import { useEffect, useState } from "react";
import { narrowMediaType, isAddonNativeMeta, type Meta } from "@/lib/cinemeta";
import { animeKitsuMeta } from "@/lib/providers/anime-kitsu-addon";
import { externalToKitsu, kitsuToImdb } from "@/lib/providers/anime-mapping";
import { aniZipByAnidb, aniZipByAnilist, aniZipByMal } from "@/lib/providers/anizip";
import { tmdbImdbCached, tmdbImdbId } from "@/lib/providers/tmdb";
import { cinemetaImdbFallback } from "./picker-utils";

export type ResolvedImdb = {
  id: string | null;
  verified: boolean;
  kitsuId?: string | null;
  settled: boolean;
};

const UNRESOLVED_PENDING: ResolvedImdb = { id: null, verified: false, settled: false };
const UNRESOLVED_SETTLED: ResolvedImdb = { id: null, verified: false, settled: true };

function initialImdb(meta: Meta): ResolvedImdb {
  if (meta.id.startsWith("tt")) return { id: meta.id, verified: true, settled: true };
  if (meta.id.startsWith("tmdb:")) {
    const cached = tmdbImdbCached(meta.id);
    if (cached) return { id: cached, verified: true, settled: true };
  }
  if (meta.id.startsWith("kitsu:")) {
    return { id: null, verified: false, kitsuId: meta.id, settled: false };
  }
  if (/^(mal|anilist|anidb):/.test(meta.id)) return UNRESOLVED_PENDING;
  if (isAddonNativeMeta(meta)) return UNRESOLVED_SETTLED;
  return UNRESOLVED_PENDING;
}

export function useImdbId(meta: Meta, tmdbKey: string | undefined, retry = 0): ResolvedImdb {
  const [state, setState] = useState(() => ({ metaId: meta.id, retry, value: initialImdb(meta) }));
  useEffect(() => {
    let cancelled = false;
    const set = (value: ResolvedImdb) => {
      if (!cancelled) setState({ metaId: meta.id, retry, value });
    };
    const initial = initialImdb(meta);
    setState((prev) => prev.metaId === meta.id && prev.retry === retry &&
      prev.value.id === initial.id && prev.value.kitsuId === initial.kitsuId &&
      prev.value.verified === initial.verified && prev.value.settled === initial.settled
      ? prev : { metaId: meta.id, retry, value: initial });
    if (initial.settled) return;
    if (/^(kitsu|mal|anilist|anidb):/.test(meta.id)) {
      (async () => {
        const [scheme, rawNum] = meta.id.split(":");
        const parsedNum = parseInt(rawNum ?? "", 10);
        const armSource = scheme === "mal" ? "myanimelist" : scheme;
        const mapping = Number.isFinite(parsedNum) && scheme !== "kitsu"
          ? externalToKitsu(armSource, parsedNum).catch(() => null)
          : null;
        const imdbFallback = scheme === "kitsu" && Number.isFinite(parsedNum)
          ? kitsuToImdb(parsedNum).catch(() => null)
          : null;
        const addonRes = await animeKitsuMeta(meta.id).catch(() => null);
        if (cancelled) return;
        const addonKitsu = scheme === "kitsu" ? meta.id
          : addonRes?.id?.startsWith("kitsu:") ? addonRes.id : null;
        // The addon is authoritative when both IDs are present. The fallback
        // providers may still be fetching their much larger mapping files.
        if (addonKitsu && addonRes?.imdb_id) {
          set({ id: addonRes.imdb_id, verified: true, kitsuId: addonKitsu, settled: true });
          return;
        }
        let mappedKitsuNum = addonKitsu ? null : await mapping;
        if (cancelled) return;
        if (
          scheme !== "kitsu" &&
          !addonKitsu && mappedKitsuNum == null &&
          scheme !== "mal" &&
          typeof meta.malId === "number" &&
          Number.isFinite(meta.malId)
        ) {
          mappedKitsuNum = await externalToKitsu("myanimelist", meta.malId).catch(() => null);
        }
        if (cancelled) return;
        const readyKitsu = addonKitsu ?? (mappedKitsuNum != null ? `kitsu:${mappedKitsuNum}` : null);
        if (readyKitsu && scheme !== "kitsu" && !addonRes?.imdb_id) {
          set({ id: null, verified: false, kitsuId: readyKitsu, settled: false });
        }
        let azFallback = null;
        if (
          scheme !== "kitsu" &&
          Number.isFinite(parsedNum) &&
          (!addonRes?.imdb_id || !readyKitsu)
        ) {
          azFallback =
            scheme === "mal"
              ? await aniZipByMal(parsedNum).catch(() => null)
              : scheme === "anilist"
                ? await aniZipByAnilist(parsedNum).catch(() => null)
                : scheme === "anidb"
                  ? await aniZipByAnidb(parsedNum).catch(() => null)
                  : null;
        }
        const azKitsuNum =
          typeof azFallback?.mappings?.kitsu_id === "number" ? azFallback.mappings.kitsu_id : null;
        if (cancelled) return;
        const resolvedKitsuId = readyKitsu ?? (azKitsuNum != null ? `kitsu:${azKitsuNum}` : null);
        const directImdb = addonRes?.imdb_id ?? azFallback?.mappings?.imdb_id ?? null;
        if (directImdb) {
          set({ id: directImdb, verified: true, kitsuId: resolvedKitsuId, settled: true });
          return;
        }
        const fallback = await imdbFallback;
        if (fallback) {
          set({ id: fallback, verified: true, kitsuId: resolvedKitsuId, settled: true });
          return;
        }
        if (resolvedKitsuId && scheme !== "kitsu") {
          const kNum = parseInt(resolvedKitsuId.slice("kitsu:".length), 10);
          const fallbackImdb = Number.isFinite(kNum) ? await kitsuToImdb(kNum).catch(() => null) : null;
          set(
            fallbackImdb
              ? { id: fallbackImdb, verified: true, kitsuId: resolvedKitsuId, settled: true }
              : { id: null, verified: false, kitsuId: resolvedKitsuId, settled: true },
          );
          return;
        }
        set({ id: null, verified: false, kitsuId: resolvedKitsuId, settled: true });
      })();
      return () => {
        cancelled = true;
      };
    }
    (async () => {
      if (tmdbKey) {
        const id = await tmdbImdbId(tmdbKey, meta.id).catch(() => null);
        if (id) {
          set({ id, verified: true, settled: true });
          return;
        }
      }
      if (cancelled) return;
      const fallback = await cinemetaImdbFallback(
        meta.name,
        narrowMediaType(meta.type),
        meta.releaseInfo,
      ).catch(() => null);
      set(fallback ? { id: fallback, verified: false, settled: true } : UNRESOLVED_SETTLED);
    })();
    return () => {
      cancelled = true;
    };
  }, [meta, tmdbKey, retry]);
  return state.metaId === meta.id && state.retry === retry ? state.value : initialImdb(meta);
}

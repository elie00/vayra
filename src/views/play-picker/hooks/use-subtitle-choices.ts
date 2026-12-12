import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth";
import type { Addon } from "@/lib/addons";
import { gatherSubtitleAddons } from "@/lib/subtitles/addon-source";
import { filterToPreferredSubLangs, languageName } from "@/lib/subtitles/language";
import { searchSubtitles } from "@/lib/subtitles/search";
import type { SubResult } from "@/lib/subtitles/types";
import { useSettings } from "@/lib/settings";
import type { PlayerSrc } from "@/lib/view";

export type SubtitleLangGroup = { langKey: string; langDisplay: string; items: SubResult[] };

function isAnimeSrc(src: PlayerSrc): boolean {
  return (
    !!src.meta.id?.startsWith("kitsu:") ||
    !!src.meta.id?.startsWith("mal:") ||
    (src.meta.genres ?? []).some((g) => g.toLowerCase() === "anime")
  );
}

function isJapanese(lang: string): boolean {
  const l = lang.trim().toLowerCase();
  return l === "ja" || l === "jpn" || l === "jp" || l === "japanese";
}

export function useSubtitleChoices(src: PlayerSrc) {
  const { settings } = useSettings();
  const { authKey } = useAuth();
  const [results, setResults] = useState<SubResult[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const preferredLangs = useMemo(() => {
    const primary = settings.preferredSubLangs?.length
      ? settings.preferredSubLangs
      : settings.preferredLanguages ?? [];
    const base = primary.length > 0 ? primary : ["English"];
    return isAnimeSrc(src) ? base : base.filter((l) => !isJapanese(l));
  }, [settings.preferredSubLangs, settings.preferredLanguages, src]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(false);
    setResults(null);
    void (async () => {
      let addons: Addon[] = [];
      try {
        addons = await gatherSubtitleAddons(authKey);
      } catch {
        addons = [];
      }
      const enabled = settings.subProvidersEnabled ?? {};
      try {
        const r = await searchSubtitles(
          {
            imdbId: src.imdbId ?? (src.meta.id?.startsWith("tt") ? src.meta.id : undefined),
            stremioId: src.meta.id,
            type: src.meta.type === "series" ? "series" : "movie",
            season: src.episode?.season,
            episode: src.episode?.episode,
            langs: preferredLangs,
            filename: src.streamRef?.parsedTitle ?? src.streamRef?.title ?? undefined,
          },
          {
            providers: {
              wyzie: enabled.wyzie ?? true,
              addons: enabled.addons ?? true,
              opensubtitles: enabled.opensubtitles ?? true,
            },
            addons,
            preferredLangs,
            streamHints: {
              release: src.streamRef?.title ?? src.streamRef?.parsedTitle ?? null,
              source: src.streamRef?.source ?? null,
              resolution: src.streamRef?.resolution ?? null,
            },
          },
        );
        if (!cancelled) {
          setResults(r);
          setLoading(false);
        }
      } catch {
        if (!cancelled) {
          setError(true);
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [src.url, authKey, preferredLangs, settings.subProvidersEnabled, src.imdbId, src.meta.id, src.meta.type, src.episode?.season, src.episode?.episode, src.streamRef?.parsedTitle, src.streamRef?.title, src.streamRef?.source, src.streamRef?.resolution]);

  const filterPreferred =
    (settings as { filterSubtitlesToPreferredLangs?: boolean }).filterSubtitlesToPreferredLangs === true;

  const filteredResults = useMemo(() => {
    if (!results) return null;
    return filterToPreferredSubLangs(results, {
      enabled: filterPreferred,
      preferredSubLangs: settings.preferredSubLangs,
      preferredLanguages: settings.preferredLanguages,
    });
  }, [results, filterPreferred, settings.preferredSubLangs, settings.preferredLanguages]);

  const groups = useMemo<SubtitleLangGroup[]>(() => {
    if (!filteredResults) return [];
    const m = new Map<string, SubResult[]>();
    for (const r of filteredResults) {
      const key = languageName(r.lang);
      const arr = m.get(key) ?? [];
      arr.push(r);
      m.set(key, arr);
    }
    return [...m.entries()].map(([langDisplay, items]) => ({
      langKey: langDisplay,
      langDisplay,
      items,
    }));
  }, [filteredResults]);

  const bestId = filteredResults && filteredResults.length > 0 ? filteredResults[0].id : null;

  return { loading, error, results: filteredResults, groups, bestId };
}

import { Check, Loader2, Plus, Save, Search as SearchIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Flag } from "@/components/flag";
import { useAuth } from "@/lib/auth";
import type { Addon } from "@/lib/addons";
import { downloadText } from "@/lib/download-text";
import { gatherSubtitleAddons } from "@/lib/subtitles/addon-source";
import { filterToPreferredSubLangs, languageName } from "@/lib/subtitles/language";
import { searchSubtitles } from "@/lib/subtitles/search";
import type { SubResult } from "@/lib/subtitles/types";
import { useSettings } from "@/lib/settings";
import { useT } from "@/lib/i18n";
import type { SubtitleMenuProps } from "./types";
import { isVeryNewRelease } from "./utils";

export function SearchSection(props: SubtitleMenuProps) {
  const t = useT();
  const { metaImdbId, metaTitle, season, episode, onAddSubtitle } = props;
  const { settings } = useSettings();
  const { authKey } = useAuth();
  const [query, setQuery] = useState(
    metaTitle && season != null && episode != null
      ? `${metaTitle} S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`
      : (metaTitle ?? ""),
  );
  const [results, setResults] = useState<SubResult[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [hideHI, setHideHI] = useState(false);
  const [forcedOnly, setForcedOnly] = useState(false);
  const [addons, setAddons] = useState<Addon[] | null>(null);
  const [addonsLoading, setAddonsLoading] = useState(true);
  const initialSearchDone = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setAddonsLoading(true);
    gatherSubtitleAddons(authKey)
      .then((a) => {
        if (!cancelled) {
          setAddons(a);
          setAddonsLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAddons([]);
          setAddonsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [authKey]);

  const run = useCallback(async () => {
    setLoading(true);
    setResults(null);
    try {
      const enabled = settings.subProvidersEnabled ?? {};
      const searchQuery = {
        imdbId: metaImdbId ?? undefined,
        title: !metaImdbId ? query : undefined,
        season: season ?? undefined,
        episode: episode ?? undefined,
        langs: settings.preferredSubLangs ?? [],
      };
      const searchOpts = {
        providers: {
          wyzie: enabled.wyzie === true,
          addons: enabled.addons ?? true,
          opensubtitles: enabled.opensubtitles ?? true,
        },
        addons: addons ?? [],
        preferredLangs: settings.preferredSubLangs ?? [],
      };
      
      // Log search attempt for debugging (will appear in terminal).
      // Never log the query — it is typically the watched title.
      console.log('[SUBTITLES SEARCH] Starting with:', {
        hasImdbId: !!metaImdbId,
        addonsCount: addons?.length ?? 0,
        providers: searchOpts.providers,
      });

      const r = await searchSubtitles(searchQuery, searchOpts);
      
      // Log results by source (will appear in terminal)
      const bySource = r.reduce((acc, sub) => {
        acc[sub.source] = (acc[sub.source] || 0) + 1;
        return acc;
      }, {} as Record<string, number>);
      console.log('[SUBTITLES SEARCH] Complete:', { 
        total: r.length, 
        bySource,
        addonResults: bySource.addon || 0,
        opensubtitlesResults: bySource.opensubtitles || 0,
      });
      
      setResults(r);
    } finally {
      setLoading(false);
    }
  }, [addons, episode, metaImdbId, query, season, settings.preferredSubLangs, settings.subProvidersEnabled]);

  useEffect(() => {
    // Only run initial auto-search once, after addons are loaded
    if (!metaImdbId || addons === null || addonsLoading || initialSearchDone.current) return;
    initialSearchDone.current = true;
    void run();
  }, [metaImdbId, addons, addonsLoading, run]);

  const filterPreferred =
    (settings as { filterSubtitlesToPreferredLangs?: boolean }).filterSubtitlesToPreferredLangs === true;

  const langFiltered = useMemo(() => {
    if (!results) return null;
    return filterToPreferredSubLangs(results, {
      enabled: filterPreferred,
      preferredSubLangs: settings.preferredSubLangs,
      preferredLanguages: settings.preferredLanguages,
    });
  }, [results, filterPreferred, settings.preferredSubLangs, settings.preferredLanguages]);

  const filtered = useMemo(() => {
    if (!langFiltered) return null;
    return langFiltered.filter((r) => {
      if (hideHI && r.hearingImpaired) return false;
      if (forcedOnly && !r.forced) return false;
      return true;
    });
  }, [langFiltered, hideHI, forcedOnly]);

  const grouped = useMemo(() => {
    if (!filtered) return [] as Array<{ lang: string; items: SubResult[] }>;
    const m = new Map<string, SubResult[]>();
    for (const r of filtered) {
      const key = languageName(r.lang);
      const list = m.get(key) ?? [];
      list.push(r);
      m.set(key, list);
    }
    return [...m.entries()].map(([lang, items]) => ({ lang, items }));
  }, [filtered]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-4 py-3">
        <div className="relative flex-1">
          <SearchIcon
            size={14}
            strokeWidth={2.2}
            className="absolute start-3 top-1/2 -translate-y-1/2 text-white/50"
          />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void run();
            }}
            placeholder={metaImdbId ? t("Refine search") : t("Title")}
            className="h-9 w-full rounded-lg border border-white/12 bg-white/[0.06] ps-9 pe-3 text-[13.5px] text-white placeholder:text-white/40 focus:border-white/50 focus:outline-none"
          />
        </div>
        <button
          onClick={() => void run()}
          disabled={loading || (!metaImdbId && !query.trim())}
          className="flex h-9 items-center gap-1.5 rounded-lg border border-white/12 bg-white/10 px-4 text-[13px] font-semibold text-white transition-colors hover:bg-white/18 disabled:opacity-40"
        >
          {loading ? <Loader2 size={13} className="animate-spin" /> : t("Search")}
        </button>
      </div>

      {langFiltered && langFiltered.length > 0 && (
        <div className="flex items-center gap-1.5 px-4 pb-2.5">
          <FilterChip active={!hideHI} onClick={() => setHideHI((v) => !v)}>
            {t("Show HI/SDH")}
          </FilterChip>
          <FilterChip active={forcedOnly} onClick={() => setForcedOnly((v) => !v)}>
            {t("Forced only")}
          </FilterChip>
          <span className="ms-auto text-[11.5px] tabular-nums text-white/55">
            {t("{shown} of {total}", { shown: filtered?.length ?? 0, total: langFiltered.length })}
          </span>
        </div>
      )}

      {loading && results == null && (
        <p className="flex items-center gap-2 px-4 py-3 text-[13px] text-white/70">
          <Loader2 size={14} className="animate-spin text-white" />
          {addonsLoading 
            ? t("Loading subtitle addons…")
            : t("Searching {count} sources…", { count: 1 + (addons?.length ?? 0) })}
        </p>
      )}
      {langFiltered !== null && langFiltered.length === 0 && (
        <p className="px-4 py-3 text-[13px] text-white/70">
          {isVeryNewRelease(props.metaReleaseDate)
            ? t("Movie's too new. Subtitles haven't been published yet.")
            : t("No subtitles found.")}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {grouped.map(({ lang, items }) => (
          <div key={lang} className="border-t border-white/12">
            <div className="flex items-center gap-2 bg-white/[0.03] px-4 py-1.5">
              <Flag language={lang} size="sm" showLabel={false} />
              <span className="text-[11.5px] font-bold uppercase tracking-[0.16em] text-white/70">
                {lang}
              </span>
              <span className="text-[11px] tabular-nums text-white/50">{items.length}</span>
            </div>
            {items.slice(0, 30).map((r) => (
              <ResultRow
                key={r.id}
                result={r}
                lang={lang}
                onAdd={() => onAddSubtitle(r.url, r.lang, r.title)}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function ResultRow({
  result,
  lang,
  onAdd,
}: {
  result: SubResult;
  lang: string;
  onAdd: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const download = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(result.url);
      const text = await res.text();
      const ext = (result.format || "srt").toLowerCase();
      const base = (result.title || result.lang || "subtitle").replace(/[\\/:*?"<>|]/g, "_");
      const ok = await downloadText(`${base}.${ext}`, text, [ext], t("Subtitle"));
      if (ok) {
        setSaved(true);
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setSaved(false), 1400);
      }
    } catch {
      /* noop */
    } finally {
      setBusy(false);
    }
  };

  // Enhanced source display with color coding
  const sourceColor = {
    addon: "text-blue-400",
    opensubtitles: "text-emerald-400",
    wyzie: "text-purple-400",
    jimaku: "text-[#bfd0df]",
  }[result.source] || "text-white/55";

  return (
    <div className="group flex w-full items-start gap-3 px-4 py-2.5 transition-colors hover:bg-white/[0.06]">
      <button
        onClick={onAdd}
        className="flex min-w-0 flex-1 items-start gap-3 text-start"
      >
        <Plus
          size={13}
          strokeWidth={2.4}
          className="mt-1 shrink-0 text-white/50 transition-colors group-hover:text-white"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-[13.5px] text-white">{result.title || lang}</span>
          <span className="flex items-center gap-2 text-[11.5px] text-white/55">
            <span className={`font-semibold capitalize ${sourceColor}`}>{result.source}</span>
            {result.format && (
              <>
                <span aria-hidden>·</span>
                <span className="uppercase">{result.format}</span>
              </>
            )}
            {typeof result.downloads === "number" && result.downloads > 0 && (
              <>
                <span aria-hidden>·</span>
                <span>{t("{count} dl", { count: compactNumber(result.downloads) })}</span>
              </>
            )}
            {result.hearingImpaired && (
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-white/80">
                {t("HI/SDH")}
              </span>
            )}
            {result.forced && (
              <span className="rounded bg-white/16 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-white">
                {t("Forced")}
              </span>
            )}
          </span>
        </div>
      </button>
      <button
        type="button"
        title={saved ? t("Saved to disk") : t("Download to disk")}
        aria-label={t("Download subtitle to disk")}
        onClick={(e) => {
          e.stopPropagation();
          void download();
        }}
        className={`mt-0.5 inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors ${
          saved ? "text-white" : "text-white/55 hover:bg-white/10 hover:text-white"
        }`}
      >
        {busy ? (
          <Loader2 size={13} className="animate-spin" />
        ) : saved ? (
          <Check size={13} strokeWidth={2.4} />
        ) : (
          <Save size={13} strokeWidth={2} />
        )}
      </button>
    </div>
  );
}

function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex h-7 items-center rounded-full px-2.5 text-[11.5px] font-semibold transition-colors ${
        active
          ? "bg-accent/18 text-white ring-1 ring-accent/45"
          : "bg-white/[0.08] text-white/70 hover:bg-white/[0.14] hover:text-white"
      }`}
    >
      {children}
    </button>
  );
}

function compactNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

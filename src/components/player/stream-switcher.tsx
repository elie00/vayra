import { Filter, Languages, MousePointerClick, RefreshCw, X, Zap } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { resolveAddonLogo } from "@/components/addon-logo";
import { HostSourceBanner } from "@/components/host-source-banner";
import { Tooltip } from "./transport/tooltip";
import { fetchInstalledAddons } from "@/lib/addon-store";
import { userAddons, type Addon } from "@/lib/addons";
import { useAuth } from "@/lib/auth";
import { useDebridClients } from "@/lib/debrid/registry";
import { peekPickerCache, subscribePickerCache } from "@/lib/picker-cache";
import { useSettings } from "@/lib/settings";
import type { ScoredStream } from "@/lib/streams/types";
import { hasCachedMarker } from "@/lib/streams/cached";
import type { SourceDescriptor } from "@/lib/together/protocol";
import { buildMatchScores, matchBadge } from "@/lib/together/source-match";
import { addonInstanceKey, buildAddonOptions } from "@/views/play-picker/picker-utils";
import type { Meta } from "@/lib/cinemeta";
import type { PlayEpisode, PlayerStreamRef } from "@/lib/view";
import { useT } from "@/lib/i18n";
import { useActiveKid } from "@/lib/profiles";
import { AddonFilterMenu, QualityFilterMenu, SourceFilterMenu } from "./stream-switcher/filter-dropdowns";
import { sourceGroup } from "@/views/play-picker/quality-filter";
import { KidsStreamSwitcher } from "./stream-switcher/kids-switcher";
import { abbreviateLanguages, normalizeLangCode, streamMatchesLangs } from "./stream-switcher/lang-utils";
import { QUALITY_BADGE, QUALITY_LABEL, QUALITY_ORDER, qualityKey, type QualityKey } from "./stream-switcher/quality";
import { CinemaSourceRow } from "@/views/play-picker/cinema-source-row";
import { matchesQuickFilter, QuickFilterBar, type QuickFilterKey } from "@/views/play-picker/quick-filter-bar";
import { isCurrentStream, streamKey } from "./stream-switcher/switcher-row";
import { useSwitcherRefresh } from "./stream-switcher/use-switcher-refresh";

function isHiddenAddon(addonId: string, addonName?: string): boolean {
  const id = (addonId || "").toLowerCase();
  const name = (addonName || "").toLowerCase();
  return id.includes("watchhub") || name.includes("watchhub");
}

export function StreamSwitcher({
  open,
  onClose,
  onPick,
  resolvingKey,
  errorMessage,
  currentUrl,
  currentInfoHash,
  currentFileIdx,
  currentRef,
  debridSlugs,
  meta,
  episode,
  imdbId,
  hostSource,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (stream: ScoredStream) => void;
  resolvingKey: string | null;
  errorMessage?: string | null;
  currentUrl: string;
  currentInfoHash?: string | null;
  currentFileIdx?: number | null;
  currentRef?: PlayerStreamRef | null;
  debridSlugs: string[];
  meta: Meta;
  episode?: PlayEpisode;
  imdbId?: string | null;
  hostSource?: SourceDescriptor | null;
}) {
  const t = useT();
  const kid = useActiveKid();
  const { authKey } = useAuth();
  const { settings } = useSettings();
  const debrids = useDebridClients();
  const baseLangs = useMemo(() => settings.preferredLanguages ?? [], [settings.preferredLanguages]);
  const isAnimeRequest =
    typeof meta.id === "string" && (meta.id.startsWith("kitsu:") || meta.id.startsWith("mal:"));
  const preferredLangs = useMemo(() => {
    const codes = settings.preferredAudioLangs ?? [];
    const animeAdd = isAnimeRequest ? ["Japanese"] : [];
    const all = [...baseLangs, ...codes, ...animeAdd];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const lang of all) {
      const code = normalizeLangCode(lang);
      if (!isAnimeRequest && code === "ja") continue;
      if (seen.has(code)) continue;
      seen.add(code);
      out.push(lang);
    }
    return out;
  }, [baseLangs, settings.preferredAudioLangs, isAnimeRequest]);
  const [cache, setCache] = useState(() => peekPickerCache(meta, episode));
  const [addonLogos, setAddonLogos] = useState<Map<string, string | null>>(new Map());
  const [filterToPreferred, setFilterToPreferred] = useState(
    settings.requirePreferredLanguage === true && preferredLangs.length > 0,
  );

  useEffect(
    () => subscribePickerCache(() => setCache(peekPickerCache(meta, episode))),
    [meta, episode],
  );

  const { refreshing, refresh } = useSwitcherRefresh({ meta, episode, imdbId: imdbId ?? null, active: open });

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const installed = await fetchInstalledAddons().catch(() => [] as Addon[]);
      const stremio = authKey ? await userAddons(authKey).catch(() => [] as Addon[]) : [];
      if (cancelled) return;
      const m = new Map<string, string | null>();
      const merged = [...installed, ...stremio];
      for (const a of merged) {
        const id = a.manifest?.id;
        if (!id) continue;
        m.set(id, resolveAddonLogo(a.manifest.logo, a.transportUrl));
      }
      setAddonLogos(m);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, authKey]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  const keptStreams = useMemo<ScoredStream[]>(() => cache?.result.picker.all ?? [], [cache]);
  const rejectedStreams = useMemo<ScoredStream[]>(
    () =>
      (cache?.result.rejected ?? []).map((r) => ({
        ...r.stream,
        score: 0,
        reasons: [{ signal: `filtered:${r.reason}`, delta: 0 }],
        tier: "ROUGH" as const,
      })),
    [cache],
  );
  const [showFiltered, setShowFiltered] = useState(false);
  const allStreams = useMemo<ScoredStream[]>(
    () => (showFiltered ? [...keptStreams, ...rejectedStreams] : keptStreams),
    [keptStreams, rejectedStreams, showFiltered],
  );
  const cachedStreams = useMemo(
    () =>
      allStreams.filter(
        (s) =>
          s.url != null ||
          debridSlugs.some(
            (slug) => s.cached[slug as keyof typeof s.cached] || s.inLibrary[slug as keyof typeof s.inLibrary],
          ) ||
          hasCachedMarker(s),
      ),
    [allStreams, debridSlugs],
  );
  const [cachedOnly, setCachedOnly] = useState(false);
  const baseList = cachedOnly && debridSlugs.length > 0 && cachedStreams.length > 0 ? cachedStreams : allStreams;
  const [quickFilter, setQuickFilter] = useState<QuickFilterKey>("all");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [addonFilter, setAddonFilter] = useState<string>("all");
  const [addonMenuOpen, setAddonMenuOpen] = useState(false);
  const [qualityFilter, setQualityFilter] = useState<QualityKey>("all");
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const qualityOptions = useMemo(() => {
    const counts = new Map<Exclude<QualityKey, "all">, number>();
    for (const s of allStreams) {
      const k = qualityKey(s);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return QUALITY_ORDER.filter((q) => (counts.get(q) ?? 0) > 0).map((q) => ({
      id: q,
      name: QUALITY_LABEL[q],
      count: counts.get(q) ?? 0,
      badge: QUALITY_BADGE[q],
    }));
  }, [allStreams]);
  useEffect(() => {
    if (qualityFilter !== "all" && !qualityOptions.some((o) => o.id === qualityFilter)) {
      setQualityFilter("all");
    }
  }, [qualityOptions, qualityFilter]);
  const sourceOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of allStreams) {
      const g = sourceGroup(s);
      if (g == null) continue;
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    const order = ["Remux", "BluRay", "WEB-DL", "WEBRip", "HDTV", "CAM"];
    return order
      .filter((g) => (counts.get(g) ?? 0) > 0)
      .map((g) => ({ id: g, name: g, count: counts.get(g) ?? 0 }));
  }, [allStreams]);
  useEffect(() => {
    if (sourceFilter !== "all" && !sourceOptions.some((o) => o.id === sourceFilter)) {
      setSourceFilter("all");
    }
  }, [sourceOptions, sourceFilter]);
  const addonOptions = useMemo(() => buildAddonOptions(allStreams), [allStreams]);
  useEffect(() => {
    if (addonFilter !== "all" && !addonOptions.some((o) => o.id === addonFilter)) {
      setAddonFilter("all");
    }
  }, [addonOptions, addonFilter]);
  const matchScores = useMemo(
    () => (hostSource ? buildMatchScores(allStreams, hostSource) : null),
    [allStreams, hostSource],
  );
  const addonFilteredList = useMemo(() => {
    let list: ScoredStream[];
    if (addonFilter !== "all") {
      list = baseList.filter((s) => addonInstanceKey(s) === addonFilter);
    } else {
      list = baseList.filter((s) => !isHiddenAddon(s.addonId, s.addonName));
    }
    if (qualityFilter !== "all") {
      list = list.filter((s) => qualityKey(s) === qualityFilter);
    }
    if (sourceFilter !== "all") {
      list = list.filter((s) => sourceGroup(s) === sourceFilter);
    }
    if (addonFilter === "all" && matchScores) {
      list = list.slice().sort((a, b) => (matchScores.get(b) ?? 0) - (matchScores.get(a) ?? 0));
    }
    return list;
  }, [baseList, addonFilter, qualityFilter, sourceFilter, matchScores]);
  const matchedStreams = useMemo(
    () =>
      preferredLangs.length === 0
        ? addonFilteredList
        : addonFilteredList.filter((s) => streamMatchesLangs(s, preferredLangs)),
    [addonFilteredList, preferredLangs],
  );
  const filteredList = filterToPreferred && preferredLangs.length > 0 ? matchedStreams : addonFilteredList;
  const quickFilteredList = useMemo(
    () => (quickFilter === "all" ? filteredList : filteredList.filter((s) => matchesQuickFilter(s, quickFilter))),
    [filteredList, quickFilter],
  );
  const matchCurrent = useMemo(() => {
    const norm = (v?: string | null) => (v ?? "").trim().toLowerCase();
    return (s: ScoredStream): boolean => {
      if (isCurrentStream(s, currentUrl, currentInfoHash, currentFileIdx)) return true;
      if (!currentRef) return false;
      const ref = currentRef;
      if (ref.infoHash) return false;
      const titleMatch = !!norm(ref.parsedTitle) && norm(ref.parsedTitle) === norm(s.parsedTitle);
      if (!titleMatch) return false;
      const addonMatch = !ref.addonId || ref.addonId === s.addonId;
      const resMatch = !ref.resolution || norm(ref.resolution) === norm(s.resolution);
      const sizeMatch = ref.size == null || s.size == null || ref.size === s.size;
      return addonMatch && resMatch && sizeMatch;
    };
  }, [currentUrl, currentInfoHash, currentFileIdx, currentRef]);
  const currentStream = useMemo(
    () => allStreams.find((s) => matchCurrent(s)) ?? null,
    [allStreams, matchCurrent],
  );
  const list = useMemo(() => {
    if (!currentStream) return quickFilteredList;
    const curKey = streamKey(currentStream);
    return [currentStream, ...quickFilteredList.filter((s) => streamKey(s) !== curKey)];
  }, [quickFilteredList, currentStream]);
  const [showCount, setShowCount] = useState(80);
  useEffect(() => {
    setShowCount(80);
  }, [addonFilter, qualityFilter, sourceFilter, filterToPreferred, cachedOnly, quickFilter, list.length]);
  const hiddenCount = addonFilteredList.length - matchedStreams.length;
  const uncachedHidden = allStreams.length - cachedStreams.length;
  const activeAddonName =
    addonFilter === "all" ? t("All addons") : addonOptions.find((o) => o.id === addonFilter)?.name ?? addonFilter;
  const advancedActiveCount =
    (addonFilter !== "all" ? 1 : 0) +
    (qualityFilter !== "all" ? 1 : 0) +
    (sourceFilter !== "all" ? 1 : 0) +
    (cachedOnly ? 1 : 0) +
    (filterToPreferred ? 1 : 0) +
    (showFiltered ? 1 : 0);
  const hasAdvancedControls =
    rejectedStreams.length > 0 ||
    (debridSlugs.length > 0 && uncachedHidden > 0) ||
    addonOptions.length > 1 ||
    qualityOptions.length > 1 ||
    sourceOptions.length > 1 ||
    (preferredLangs.length > 0 && hiddenCount > 0);
  const drawerEyebrow = episode
    ? `${meta.name} · S${String(episode.imdbSeason ?? episode.season).padStart(2, "0")}E${String(episode.imdbEpisode ?? episode.episode).padStart(2, "0")}`
    : t("Switch stream");
  const drawerTitle = episode ? episode.name || meta.name : meta.name;

  if (!open) return null;

  if (kid) {
    return (
      <KidsStreamSwitcher
        list={list}
        onPick={onPick}
        onClose={onClose}
        resolvingKey={resolvingKey}
        currentUrl={currentUrl}
        currentInfoHash={currentInfoHash}
        currentFileIdx={currentFileIdx}
      />
    );
  }

  return (
    <div className="pointer-events-auto absolute inset-0 z-[60] flex justify-end">
      <button
        type="button"
        aria-label={t("Close")}
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/55 backdrop-blur-[2px] animate-in fade-in duration-150"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={t("Switch stream")}
        className="relative z-10 flex h-full w-full max-w-[510px] sm:w-[440px] lg:w-[500px] flex-col bg-[var(--cinema-drawer-tint,linear-gradient(180deg,rgba(24,43,62,0.94)_0%,rgba(21,38,54,0.95)_24%,rgba(17,31,44,0.96)_54%,rgba(14,24,35,0.97)_78%,rgba(12,20,27,0.98)_100%))] text-white backdrop-blur-2xl animate-in fade-in slide-in-from-right-4 duration-150"
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-full w-16 bg-gradient-to-l from-[#111f2c]/78 via-[#111f2c]/32 to-transparent"
        />
        <header className="flex shrink-0 flex-col gap-3 bg-gradient-to-b from-[#182b3e]/92 via-[#182b3e]/55 to-transparent px-5 pb-3.5 pt-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[11px] font-semibold uppercase tracking-[0.14em] text-white/55">
                {drawerEyebrow}
              </p>
              <div className="mt-0.5 flex items-center gap-2">
                <h2 className="truncate font-display text-[18px] font-semibold leading-tight tracking-[-0.02em] text-white" dir="auto">
                  {drawerTitle}
                </h2>
                <span className="shrink-0 rounded-full bg-white/[0.08] px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-white/75 ring-1 ring-white/12">
                  {refreshing ? t("Refreshing…") : cache ? t("{n} sources", { n: list.length }) : t("No sources")}
                </span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Tooltip label={t("Refresh sources")} side="bottom">
                <button
                  type="button"
                  onClick={() => refresh()}
                  disabled={refreshing}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.08] text-white/75 ring-1 ring-white/12 transition-colors hover:bg-white/[0.14] hover:text-white disabled:cursor-default disabled:opacity-70"
                  aria-label={t("Refresh sources")}
                >
                  <RefreshCw size={14} strokeWidth={2.2} className={refreshing ? "animate-spin" : ""} />
                </button>
              </Tooltip>
              <button
                type="button"
                onClick={onClose}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.08] text-white/75 ring-1 ring-white/12 transition-colors hover:bg-white/[0.14] hover:text-white"
                aria-label={t("Close")}
              >
                <X size={15} strokeWidth={2.2} />
              </button>
            </div>
          </div>

          {allStreams.length > 0 && (
            <QuickFilterBar
              streams={allStreams}
              quickFilter={quickFilter}
              onQuickFilter={setQuickFilter}
              advancedOpen={advancedOpen}
              onToggleAdvanced={hasAdvancedControls ? () => setAdvancedOpen((v) => !v) : undefined}
              advancedActiveCount={advancedActiveCount}
            />
          )}

          {errorMessage && (
            <p
              role="alert"
              className="rounded-xl border border-danger/40 bg-danger/12 px-3 py-2 text-[12px] font-medium text-danger"
            >
              {errorMessage}
            </p>
          )}

          {advancedOpen && hasAdvancedControls && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/12 bg-white/[0.04] p-2.5">
              {rejectedStreams.length > 0 && (
                <Tooltip label={t("Show sources hidden by the trust filter")} side="bottom">
                  <button
                    type="button"
                    onClick={() => setShowFiltered((v) => !v)}
                    className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[11.5px] font-semibold transition-colors ${
                      showFiltered
                        ? "bg-accent/18 text-white ring-1 ring-accent/45"
                        : "bg-white/[0.08] text-white/70 hover:bg-white/[0.14] hover:text-white"
                    }`}
                    aria-pressed={showFiltered}
                  >
                    <Filter size={11} strokeWidth={2.2} />
                    {showFiltered ? t("Flagged shown") : t("Flagged ({n})", { n: rejectedStreams.length })}
                  </button>
                </Tooltip>
              )}
              {debridSlugs.length > 0 && uncachedHidden > 0 && (
                <button
                  type="button"
                  onClick={() => setCachedOnly((v) => !v)}
                  className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[11.5px] font-semibold transition-colors ${
                    cachedOnly
                      ? "bg-accent/18 text-white ring-1 ring-accent/45"
                      : "bg-white/[0.08] text-white/70 hover:bg-white/[0.14] hover:text-white"
                  }`}
                  aria-pressed={cachedOnly}
                >
                  <Zap size={11} fill={cachedOnly ? "currentColor" : "none"} strokeWidth={2.2} />
                  {cachedOnly ? t("Cached only ({n})", { n: uncachedHidden }) : t("Cached only")}
                </button>
              )}
              {addonOptions.length > 1 && (
                <AddonFilterMenu
                  addonFilter={addonFilter}
                  setAddonFilter={setAddonFilter}
                  open={addonMenuOpen}
                  setOpen={setAddonMenuOpen}
                  addonOptions={addonOptions}
                  addonLogos={addonLogos}
                  totalCount={allStreams.length}
                  activeAddonName={activeAddonName}
                />
              )}
              {qualityOptions.length > 1 && (
                <QualityFilterMenu
                  qualityFilter={qualityFilter}
                  setQualityFilter={setQualityFilter}
                  open={qualityMenuOpen}
                  setOpen={setQualityMenuOpen}
                  qualityOptions={qualityOptions}
                  totalCount={allStreams.length}
                />
              )}
              {sourceOptions.length > 1 && (
                <SourceFilterMenu
                  sourceFilter={sourceFilter}
                  setSourceFilter={setSourceFilter}
                  open={sourceMenuOpen}
                  setOpen={setSourceMenuOpen}
                  sourceOptions={sourceOptions}
                  totalCount={allStreams.length}
                />
              )}
              {preferredLangs.length > 0 && hiddenCount > 0 && (
                <button
                  type="button"
                  onClick={() => setFilterToPreferred((v) => !v)}
                  className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[11.5px] font-semibold transition-colors ${
                    filterToPreferred
                      ? "bg-accent/18 text-white ring-1 ring-accent/45"
                      : "bg-white/[0.08] text-white/70 hover:bg-white/[0.14] hover:text-white"
                  }`}
                  aria-pressed={filterToPreferred}
                >
                  <Languages size={13} strokeWidth={2.2} />
                  {filterToPreferred
                    ? t("{langs} only · {n} hidden", { langs: abbreviateLanguages(preferredLangs), n: hiddenCount })
                    : t("{langs} only", { langs: abbreviateLanguages(preferredLangs) })}
                </button>
              )}
            </div>
          )}
        </header>

        {hostSource && <HostSourceBanner source={hostSource} compact />}

        {!cache || list.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 py-12 text-center">
            <p className="text-[13.5px] text-white/65">
              {refreshing ? t("Looking for sources…") : t("No sources loaded for this title yet.")}
            </p>
            <button
              type="button"
              onClick={() => refresh()}
              disabled={refreshing}
              className="flex h-10 items-center gap-2 rounded-md bg-white/[0.08] px-4 text-[13px] font-semibold text-white ring-1 ring-white/12 transition-colors hover:bg-white/[0.14] disabled:opacity-70"
            >
              <RefreshCw size={14} strokeWidth={2.2} className={refreshing ? "animate-spin" : ""} />
              {t("Refresh sources")}
            </button>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 [&::-webkit-scrollbar]:w-2.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-white/15 hover:[&::-webkit-scrollbar-thumb]:bg-white/30">
            <div className="flex flex-col gap-2">
              {list.slice(0, showCount).map((s, i) => {
                const isCur = matchCurrent(s);
                return (
                  <CinemaSourceRow
                    key={`${s.addonId}-${s.infoHash ?? s.url ?? i}`}
                    stream={s}
                    mode="switch"
                    isCurrent={isCur}
                    resolving={resolvingKey === streamKey(s)}
                    match={matchBadge(matchScores?.get(s))}
                    debrids={debrids}
                    episodeHint={episode ? { season: episode.season, episode: episode.episode } : undefined}
                    currentUrlOverride={isCur ? currentUrl : undefined}
                    onPick={() => onPick(s)}
                  />
                );
              })}
              {list.length > showCount && (
                <button
                  type="button"
                  onClick={() => setShowCount((n) => n + 80)}
                  className="mt-1 flex w-full items-center justify-center gap-2 rounded-xl bg-white/[0.08] px-4 py-2.5 text-[12.5px] font-semibold text-white/75 ring-1 ring-white/12 transition-colors hover:bg-white/[0.14] hover:text-white"
                >
                  {t("Load more")}
                  <span className="text-[11px] tabular-nums text-white/50">
                    {t("{n} hidden", { n: list.length - showCount })}
                  </span>
                </button>
              )}
            </div>
          </div>
        )}

        <footer className="flex shrink-0 items-center justify-between gap-4 bg-gradient-to-t from-[#0c141b]/95 via-[#0c141b]/65 to-transparent px-5 py-2.5 text-[11.5px] text-white/55">
          <span className="flex items-center gap-2">
            <MousePointerClick size={13} strokeWidth={2.2} />
            {t("Click any source to swap in place")}
          </span>
          <span className="flex items-center gap-1.5">
            <kbd className="inline-flex h-[18px] items-center justify-center rounded-[5px] border border-white/14 bg-white/10 px-1.5 font-sans text-[10.5px] font-semibold tracking-normal text-white/75">
              Esc
            </kbd>
            {t("to close")}
          </span>
        </footer>
      </aside>
    </div>
  );
}

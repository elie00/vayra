import { useEffect, useMemo, useState } from "react";
import { addonLogoSrc, resolveAddonLogo } from "@/components/addon-logo";
import type { Addon } from "@/lib/addons";
import type { DebridStore } from "@/lib/debrid/types";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { matchesCustomFilter, type CustomStreamFilter } from "@/lib/streams/custom-filters";
import type { ScoredStream } from "@/lib/streams/types";
import { AddonErrorBanner } from "./addon-error-banner";
import { CinemaSourceRow } from "./cinema-source-row";
import { DownloadPresetsStrip } from "./download-presets-strip";
import { ExternalLinksStrip } from "./external-links-strip";
import { FacetMenuRow } from "./facet-menu-row";
import { FilterBuilder } from "./filter-builder";
import { addonInstanceKey, buildAddonOptions } from "./picker-utils";
import { matchesQuickFilter, QuickFilterBar, type QuickFilterKey } from "./quick-filter-bar";
import { collapseCloneClusters, pickSmartIntents, type SmartIntentKind } from "./smart-picks";
import { FACET_DIMS, facetOptions, matchesFacets, type FacetState } from "./stream-facets";
import {
  classifyStreams,
  groupPlayableByQuality,
  rankPlayableStreams,
  type QualityBucketKey,
} from "./stream-presentation";

const INITIAL_GROUP_LIMIT = 5;

export function StremioLayout({
  streams,
  addons,
  debrids = [],
  episodeHint,
  pipelineDone,
  loadingAddonCount,
  failedStreams,
  preserveOrder,
  matchFor,
  onPlay,
  download = false,
  isAnime: _isAnime = false,
}: {
  streams: ScoredStream[];
  addons: Addon[] | null;
  debrids?: DebridStore[];
  episodeHint?: { season?: number | null; episode?: number | null; absolute?: number | null };
  pipelineDone: boolean;
  loadingAddonCount: number;
  failedStreams: Map<ScoredStream, string>;
  preserveOrder?: boolean;
  matchFor?: (s: ScoredStream) => "same" | "close" | null;
  onPlay: (stream: ScoredStream) => void;
  download?: boolean;
  isAnime?: boolean;
}) {
  void _isAnime;
  const t = useT();
  const [filter, setFilter] = useState<string>("all");
  const [quickFilter, setQuickFilter] = useState<QuickFilterKey>("all");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [allSourcesOpen, setAllSourcesOpen] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [facet, setFacet] = useState<FacetState>({});
  const { settings, update } = useSettings();
  const customFilters = settings.customStreamFilters;
  const [activeFilterId, setActiveFilterId] = useState<string | null>(null);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingFilter, setEditingFilter] = useState<CustomStreamFilter | null>(null);
  const activeFilter = customFilters.find((f) => f.id === activeFilterId) ?? null;
  const addonLogoMap = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const a of addons ?? []) {
      const logo = resolveAddonLogo(a.manifest.logo, a.transportUrl);
      if (a.transportUrl) m.set(a.transportUrl, logo);
      if (!m.has(a.manifest.id)) m.set(a.manifest.id, logo);
    }
    return m;
  }, [addons]);
  void addonLogoMap;
  const addonRank = useMemo(() => {
    const m = new Map<string, number>();
    (addons ?? []).forEach((a, i) => {
      if (a.transportUrl) m.set(a.transportUrl, i);
    });
    return m;
  }, [addons]);
  const addonOptions = useMemo(() => buildAddonOptions(streams, addonRank), [streams, addonRank]);
  const addonFiltered = useMemo(
    () => (filter === "all" ? streams : streams.filter((s) => addonInstanceKey(s) === filter)),
    [streams, filter],
  );
  const customFiltered = useMemo(
    () => (activeFilter ? addonFiltered.filter((s) => matchesCustomFilter(s, activeFilter)) : addonFiltered),
    [addonFiltered, activeFilter],
  );
  const facetData = useMemo(
    () =>
      FACET_DIMS.map((dim) => {
        const base = customFiltered.filter((s) => matchesFacets(s, facet, dim.key));
        return { dim, options: facetOptions(base, dim), total: base.length, value: facet[dim.key] ?? "all" };
      }),
    [customFiltered, facet],
  );
  useEffect(() => {
    for (const f of facetData) {
      if (f.value !== "all" && !f.options.some((o) => o.key === f.value)) {
        setFacet((prev) => ({ ...prev, [f.dim.key]: "all" }));
      }
    }
  }, [facetData]);
  useEffect(() => {
    if (activeFilterId && !customFilters.some((f) => f.id === activeFilterId)) setActiveFilterId(null);
  }, [customFilters, activeFilterId]);
  const visibleStreams = useMemo(() => {
    const filtered = customFiltered.filter(
      (s) => matchesFacets(s, facet) && matchesQuickFilter(s, quickFilter),
    );
    if (filter !== "all") return filtered;
    if (preserveOrder) return filtered;
    return rankPlayableStreams(filtered, addonRank, isInstantText);
  }, [customFiltered, facet, quickFilter, filter, addonRank, preserveOrder]);
  const classified = useMemo(() => classifyStreams(visibleStreams), [visibleStreams]);
  const clusters = useMemo(
    () => collapseCloneClusters(classified.playable),
    [classified.playable],
  );
  const backupsByPrimary = useMemo(() => {
    const map = new Map<ScoredStream, ScoredStream[]>();
    for (const c of clusters) map.set(c.primary, c.backups);
    return map;
  }, [clusters]);
  const smartPicks = useMemo(
    () =>
      pickSmartIntents(clusters, {
        preferredLanguages: settings.preferredLanguages,
        uiLanguage: settings.uiLanguage,
        failedStreams,
      }),
    [clusters, settings.preferredLanguages, settings.uiLanguage, failedStreams],
  );
  const cinemaPick = smartPicks[0] ?? null;
  const secondaryPicks = smartPicks.slice(1);
  const remainingStreams = useMemo(
    () =>
      clusters
        .filter((c) => c !== cinemaPick?.cluster)
        .map((c) => c.primary),
    [clusters, cinemaPick],
  );
  const qualityGroups = useMemo(
    () => groupPlayableByQuality(remainingStreams),
    [remainingStreams],
  );
  const intentLabelFor = (intent: SmartIntentKind) =>
    intent === "cinema"
      ? t("Cinema")
      : intent === "fast"
        ? t("Smooth & fast")
        : intent === "french"
          ? t("French audio")
          : t("Compact");
  const advancedActiveCount =
    (filter !== "all" ? 1 : 0) +
    (activeFilterId !== null ? 1 : 0) +
    Object.values(facet).filter((v) => v && v !== "all").length;
  const filtersActive = quickFilter !== "all" || advancedActiveCount > 0;
  const showAllSources = filtersActive || allSourcesOpen;
  const nothingVisible =
    classified.playable.length === 0 &&
    classified.errors.length === 0 &&
    classified.external.length === 0 &&
    streams.length > 0;
  return (
    <div className="flex flex-col gap-3">
      <QuickFilterBar
        streams={streams}
        quickFilter={quickFilter}
        onQuickFilter={setQuickFilter}
        advancedOpen={advancedOpen}
        onToggleAdvanced={() => setAdvancedOpen((v) => !v)}
        advancedActiveCount={advancedActiveCount}
      />

      {advancedOpen && (
        <div className="flex flex-col gap-2.5 rounded-xl border border-[var(--cinema-rule,var(--color-edge-soft))] bg-elevated/45 p-3">
          {addonOptions.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFilter("all")}
                className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 ${
                  filter === "all"
                    ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35"
                    : "bg-surface/75 text-ink-muted ring-1 ring-[var(--cinema-rule,var(--color-edge-soft))] hover:bg-elevated hover:text-ink"
                }`}
              >
                {t("All addons")} ({streams.length})
              </button>
              {addonOptions.map((opt) => (
                <button
                  type="button"
                  key={opt.id}
                  onClick={() => setFilter(filter === opt.id ? "all" : opt.id)}
                  className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 ${
                    filter === opt.id
                      ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35"
                      : "bg-surface/75 text-ink-muted ring-1 ring-[var(--cinema-rule,var(--color-edge-soft))] hover:bg-elevated hover:text-ink"
                  }`}
                >
                  {opt.name} ({opt.count})
                </button>
              ))}
            </div>
          )}
          <FacetMenuRow
            facets={facetData}
            onFacet={(key, v) => setFacet((prev) => ({ ...prev, [key]: v }))}
            filters={customFilters}
            activeFilterId={activeFilterId}
            onSelectFilter={setActiveFilterId}
            onNewFilter={() => {
              setEditingFilter(null);
              setBuilderOpen(true);
            }}
            onEditFilter={(f) => {
              setEditingFilter(f);
              setBuilderOpen(true);
            }}
          />
        </div>
      )}

      <AddonErrorBanner errors={classified.errors} />

      {download && quickFilter === "all" && classified.playable.length >= 2 && (
        <DownloadPresetsStrip streams={classified.playable} onPick={onPlay} />
      )}

      {cinemaPick && (
        <section aria-label={t("Best choice")}>
          <CinemaSourceRow
            stream={cinemaPick.cluster.primary}
            mode={download ? "download" : "play"}
            featured
            intentLabel={intentLabelFor(cinemaPick.intent)}
            backups={cinemaPick.cluster.backups}
            failure={failedStreams.get(cinemaPick.cluster.primary) ?? null}
            match={matchFor ? matchFor(cinemaPick.cluster.primary) : null}
            debrids={debrids}
            episodeHint={episodeHint}
            onPick={() => onPlay(cinemaPick.cluster.primary)}
          />
        </section>
      )}
      {secondaryPicks.length > 0 && (
        <section aria-label={t("Smart picks")} className="flex flex-col gap-2">
          <header className="flex items-center gap-2 px-0.5 pt-0.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-subtle">
              {t("Smart picks")}
            </h3>
            <span aria-hidden className="h-px flex-1 bg-gradient-to-r from-[var(--cinema-rule,var(--color-edge-soft))] to-transparent rtl:bg-gradient-to-l" />
          </header>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {secondaryPicks.map(({ intent, cluster }) => (
              <CinemaSourceRow
                key={`${intent}-${cluster.primary.url ?? cluster.primary.infoHash ?? cluster.primary.title}`}
                stream={cluster.primary}
                mode={download ? "download" : "play"}
                intentLabel={intentLabelFor(intent)}
                backups={cluster.backups}
                failure={failedStreams.get(cluster.primary) ?? null}
                match={matchFor ? matchFor(cluster.primary) : null}
                debrids={debrids}
                episodeHint={episodeHint}
                onPick={() => onPlay(cluster.primary)}
              />
            ))}
          </div>
        </section>
      )}
      {qualityGroups.length > 0 && (
        <div className="flex flex-col gap-3">
          {!filtersActive && (
            <button
              type="button"
              aria-expanded={showAllSources}
              onClick={() => setAllSourcesOpen((v) => !v)}
              className="flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/55 text-[12px] font-medium text-ink-muted transition-colors hover:border-edge-soft hover:bg-elevated/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              {allSourcesOpen
                ? t("Hide all sources")
                : t("All sources ({n})", { n: remainingStreams.length })}
            </button>
          )}
          {showAllSources && (
            <div className="flex flex-col gap-3.5">
              {qualityGroups.map((group) => {
                const isExpanded = Boolean(expandedGroups[group.key]);
                const hiddenCount = Math.max(0, group.streams.length - INITIAL_GROUP_LIMIT);
                const displayedStreams =
                  isExpanded || hiddenCount === 0
                    ? group.streams
                    : group.streams.slice(0, INITIAL_GROUP_LIMIT);
                return (
                  <section
                    key={group.key}
                    aria-label={qualitySectionLabel(group.key, t)}
                    className="flex flex-col gap-1.5"
                  >
                    <header className="flex items-center gap-2 px-0.5 pt-0.5">
                      <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-subtle">
                        {qualitySectionLabel(group.key, t)}
                      </h3>
                      <span className="text-[11px] font-medium tabular-nums text-ink-subtle/80">
                        {group.streams.length}
                      </span>
                      <span aria-hidden className="h-px flex-1 bg-gradient-to-r from-[var(--cinema-rule,var(--color-edge-soft))] to-transparent rtl:bg-gradient-to-l" />
                    </header>
                    <div className="flex flex-col gap-1.5">
                      {displayedStreams.map((s, i) => (
                        <CinemaSourceRow
                          key={`${s.url ?? s.infoHash ?? s.title}-${i}`}
                          stream={s}
                          mode={download ? "download" : "play"}
                          backups={backupsByPrimary.get(s)}
                          failure={failedStreams.get(s) ?? null}
                          match={matchFor ? matchFor(s) : null}
                          debrids={debrids}
                          episodeHint={episodeHint}
                          onPick={() => onPlay(s)}
                        />
                      ))}
                    </div>
                    {hiddenCount > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedGroups((prev) => ({ ...prev, [group.key]: !isExpanded }))
                        }
                        className="mt-0.5 flex h-8 w-full items-center justify-center rounded-lg border border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/55 text-[11.5px] font-medium text-ink-muted transition-colors hover:border-edge-soft hover:bg-elevated/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
                      >
                        {isExpanded
                          ? t("Show less")
                          : t("Show {n} more sources", { n: hiddenCount })}
                      </button>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      )}
      {nothingVisible && (
        <p className="rounded-xl bg-elevated/35 px-4 py-6 text-center text-[13px] text-ink-muted ring-1 ring-edge-soft/40">
          {t("No streams match these filters.")}
        </p>
      )}
      <ExternalLinksStrip links={classified.external} onOpen={onPlay} />
      {!pipelineDone && (
        <PendingAddonsPill
          addons={addons}
          streams={streams}
          fallbackCount={loadingAddonCount}
        />
      )}
      <FilterBuilder
        open={builderOpen}
        initial={editingFilter}
        onClose={() => setBuilderOpen(false)}
        onSave={(f) => {
          const exists = customFilters.some((x) => x.id === f.id);
          update({
            customStreamFilters: exists
              ? customFilters.map((x) => (x.id === f.id ? f : x))
              : [...customFilters, f],
          });
          setActiveFilterId(f.id);
          setBuilderOpen(false);
        }}
        onDelete={(id) => {
          update({ customStreamFilters: customFilters.filter((x) => x.id !== id) });
          if (activeFilterId === id) setActiveFilterId(null);
          setBuilderOpen(false);
        }}
      />
    </div>
  );
}

function PendingAddonsPill({
  addons,
  streams,
  fallbackCount,
}: {
  addons: Addon[] | null;
  streams: ScoredStream[];
  fallbackCount: number;
}) {
  const pending = useMemo(() => {
    if (!addons || addons.length === 0) return [] as Addon[];
    const returned = new Set(streams.map((s) => s.addonId));
    return addons.filter((a) => {
      const id = a.manifest?.id;
      if (!id) return false;
      const hasStream = (a.manifest?.resources ?? []).some((r) =>
        typeof r === "string" ? r === "stream" : r.name === "stream",
      );
      if (!hasStream) return false;
      return !returned.has(id);
    });
  }, [addons, streams]);
  const t = useT();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (pending.length <= 1) return;
    const timer = window.setInterval(() => setTick((v) => v + 1), 1800);
    return () => window.clearInterval(timer);
  }, [pending.length]);
  if (pending.length === 0 && fallbackCount === 0) return null;
  const current = pending.length > 0 ? pending[tick % pending.length] : null;
  return (
    <div className="pointer-events-none sticky bottom-3 z-10 mt-3 flex justify-center">
      <div
        key={current?.manifest?.id ?? "fallback"}
        className="pointer-events-auto inline-flex items-center gap-2.5 rounded-full border border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/95 px-3 py-1.5 shadow-[0_8px_24px_-12px_rgba(0,0,0,0.6)] backdrop-blur-xl animate-in fade-in slide-in-from-bottom-1 duration-200"
      >
        <Spinner />
        {current ? (
          <PendingChip addon={current} />
        ) : (
          <span className="text-[12px] text-ink-muted">
            {fallbackCount > 0
              ? fallbackCount === 1
                ? t("{count} addon loading", { count: fallbackCount })
                : t("{count} addons loading", { count: fallbackCount })
              : t("Loading more sources")}
          </span>
        )}
      </div>
    </div>
  );
}

function Spinner() {
  return (
    <span className="relative inline-block h-3 w-3">
      <span className="absolute inset-0 rounded-full border-[1.5px] border-edge" />
      <span className="absolute inset-0 animate-spin rounded-full border-[1.5px] border-transparent border-t-accent" />
    </span>
  );
}

function PendingChip({ addon }: { addon: Addon }) {
  const t = useT();
  const id = addon.manifest?.id ?? "";
  const name = addon.manifest?.name ?? id ?? "addon";
  const remoteLogo = resolveAddonLogo(addon.manifest?.logo, addon.transportUrl);
  const bundled = addonLogoSrc(id, name);
  const src = remoteLogo ?? bundled ?? null;
  return (
    <span className="flex items-center gap-2 text-[12px] text-ink">
      <span className="text-ink-subtle">{t("Waiting for")}</span>
      <span className="flex items-center gap-1.5">
        {src ? (
          <img src={src} alt="" className="h-4 w-4 rounded-sm object-contain" />
        ) : (
          <span className="flex h-4 w-4 items-center justify-center rounded-sm bg-raised text-[8.5px] font-semibold text-ink-muted">
            {name.slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="font-medium text-ink">{name}</span>
      </span>
    </span>
  );
}

function qualitySectionLabel(key: QualityBucketKey, t: (k: string) => string): string {
  return key === "other" ? t("Others") : key;
}

function isInstantText(s: ScoredStream): boolean {
  const haystack = `${s.name ?? ""} ${s.title ?? ""} ${s.description ?? ""}`.toLowerCase();
  return /\binstant\b/.test(haystack) || haystack.includes("⚡");
}

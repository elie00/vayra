import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  ArrowUpDown,
  Check,
  ChevronRight,
  Link2,
  Loader2,
  Search,
  Settings2,
  Sparkles,
  Star,
  TrendingUp,
  X,
} from "lucide-react";
import { AddonLogo } from "@/components/addon-logo";
import { openInstallerViewport } from "@/components/installer-viewport";
import { diagnoseAddon, type AddonDiagnostic } from "@/lib/addon-diagnostic";
import {
  isAddonEnabled,
  manifestRequiresConfiguration,
  manifestToConfigureUrl,
  setAddonEnabled,
} from "@/lib/addon-store";
import type { AddonCategory, AddonTag } from "@/lib/addons-store/curated";
import { categorizeAddon, type ResolvedAddon } from "@/lib/addons-store/store";
import { hasAndroidAddonBrowser } from "@/lib/android-addon-browser";
import { useT } from "@/lib/i18n";
import { isAndroidTauri } from "@/lib/platform";
import { currentPlatformCapabilities } from "@/lib/platform-capabilities";
import type { SACategory } from "@/lib/providers/stremio-addons";
import { addonKey, idOf, nameOf, subtitleFromManifest } from "@/views/addons/addons-utils";
import { CommunityBrowseList, type BrowseMode } from "@/views/addons/community-browse-list";
import { UninstallAddonButton } from "@/views/addons/uninstall-addon-button";
import { haptic } from "./haptics";
import { MacAddonsImport } from "./mac-addons-import";
import { NativeSourcesCard } from "./native-sources-card";

// The addons page on a phone, organised into three tabs:
// - Sources: native debrid setup, Mac import, and curated recommendations
// - Community: live stremio-addons.net browse with sort & category chips
// - Installed: reorder, enable/disable, configure, diagnostic, and uninstall

export type MobileAddonsTab = "recommended" | "browse" | "installed";

type Section = { id: string; categories: string[]; title: string; blurb: string };

const SECTIONS: Section[] = [
  { id: "streams", categories: ["streams"], title: "Playback sources", blurb: "Where VAYRA finds the files to play. You need at least one." },
  { id: "subtitles", categories: ["subtitles"], title: "Subtitles", blurb: "Subtitles in your languages, searched across providers." },
  { id: "metadata", categories: ["metadata"], title: "Catalogs", blurb: "More rows to browse, better posters and ratings." },
  { id: "anime", categories: ["anime"], title: "nav.anime", blurb: "Anime catalogs and sources that know their seasons." },
  { id: "live", categories: ["sports", "live-tv"], title: "Sports & live TV", blurb: "Live channels and matches." },
  { id: "tools", categories: ["tools"], title: "Extras", blurb: "Sync, ratings, trailers." },
];

const IPTV_CATEGORY_SLUGS = new Set(["live-tv", "iptv", "tv"]);

function mobileSections(allowIptv: boolean): Section[] {
  if (allowIptv) return SECTIONS;
  return SECTIONS.map((s) =>
    s.id === "live"
      ? { id: "live", categories: ["sports"], title: "nav.sports", blurb: "Live matches and sports replays." }
      : s,
  );
}

const SECTION_PREVIEW = 4;

const SORT_OPTIONS: Array<{ id: BrowseMode; label: string; Icon: typeof Star }> = [
  { id: "top", label: "Top rated", Icon: Star },
  { id: "rising", label: "Rising", Icon: TrendingUp },
  { id: "new", label: "Just added", Icon: Sparkles },
];

const TAG_LABELS: Partial<Record<AddonTag, string>> = {
  "debrid-required": "Debrid",
  free: "Free",
  official: "Official",
  configurable: "Needs setup",
};

/** Installed, enabled addons that can find something to play. */
export function playbackSourceCount(
  installed: ResolvedAddon[],
  enabled: (url: string) => boolean = isAddonEnabled,
): number {
  return installed.filter((r) => categorizeAddon(r) === "streams" && enabled(r.transportUrl)).length;
}

/** Curated addons for a section, most recommended first; adult ones never. */
export function sectionAddons(all: ResolvedAddon[], categories: string[]): ResolvedAddon[] {
  return all
    .filter((r) => r.curated && !r.curated.nsfw && categories.includes(r.curated.category as AddonCategory))
    .sort((a, b) => (b.curated?.recommended ?? 0) - (a.curated?.recommended ?? 0));
}

/** Filter community categories for display, hiding adult unless explicitly enabled and IPTV when disabled. */
export function visibleMobileCategories(
  categories: SACategory[],
  showAdult = false,
  allowIptv = currentPlatformCapabilities().iptv,
): SACategory[] {
  return categories.filter((c) => {
    if (!showAdult && c.slug === "nsfw") return false;
    if (!allowIptv && IPTV_CATEGORY_SLUGS.has(c.slug.toLowerCase())) return false;
    return true;
  });
}

function looksLikeAddonLink(value: string): boolean {
  return /^(https?|stremio):\/\//i.test(value.trim());
}

export function MobileAddons({
  allAddons,
  installed,
  loading,
  onOpen,
  onInstall,
  onInstallUrl,
  onManage,
  onUninstall,
  onReorder,
  onRefetch,
  installedIds: installedIdsProp,
  categories = [],
  browseMode: browseModeProp,
  onBrowseModeChange,
  categoryFilter: categoryFilterProp,
  onCategoryFilterChange,
  showAdultAddons = false,
}: {
  allAddons: ResolvedAddon[];
  installed: ResolvedAddon[];
  loading: boolean;
  onOpen: (id: string) => void;
  onInstall: (r: ResolvedAddon) => Promise<void>;
  onInstallUrl: (url: string) => Promise<string | null>;
  onManage: (r: ResolvedAddon) => void;
  onUninstall?: (r: ResolvedAddon) => Promise<void>;
  onReorder?: () => void;
  onRefetch?: () => void;
  installedIds?: Set<string>;
  categories?: SACategory[];
  browseMode?: BrowseMode;
  onBrowseModeChange?: (mode: BrowseMode) => void;
  categoryFilter?: string | null;
  onCategoryFilterChange?: (slug: string | null) => void;
  showAdultAddons?: boolean;
}) {
  const t = useT();
  const [tab, setTab] = useState<MobileAddonsTab>("recommended");
  const [query, setQuery] = useState("");
  const [localSort, setLocalSort] = useState<BrowseMode>("top");
  const [localCategory, setLocalCategory] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const browseMode = browseModeProp ?? localSort;
  const setBrowseMode = onBrowseModeChange ?? setLocalSort;
  const categoryFilter = categoryFilterProp !== undefined ? categoryFilterProp : localCategory;
  const setCategoryFilter = onCategoryFilterChange ?? setLocalCategory;

  const q = query.trim().toLowerCase();
  const link = looksLikeAddonLink(query);
  const sources = playbackSourceCount(installed);

  const installedIds = useMemo(
    () => installedIdsProp ?? new Set(installed.map((r) => idOf(r))),
    [installedIdsProp, installed],
  );

  const allowIptv = currentPlatformCapabilities().iptv;
  const sections = useMemo(() => mobileSections(allowIptv), [allowIptv]);
  const displayCategories = useMemo(
    () => visibleMobileCategories(categories, showAdultAddons, allowIptv),
    [categories, showAdultAddons, allowIptv],
  );

  const matches = useMemo(() => {
    if (!q || link) return [];
    const pool = tab === "installed" ? installed : allAddons;
    return pool
      .filter((r) =>
        `${nameOf(r)} ${r.manifest?.description ?? ""} ${idOf(r)}`.toLowerCase().includes(q),
      )
      .slice(0, 30);
  }, [q, link, tab, installed, allAddons]);

  const tabItems: Array<{ id: MobileAddonsTab; label: string; count?: number }> = [
    { id: "recommended", label: t("Sources") },
    { id: "browse", label: t("Community") },
    { id: "installed", label: t("Installed"), count: installed.length },
  ];

  return (
    <div className="flex-1 overflow-y-auto overscroll-contain px-4 pt-[calc(5rem+var(--harbor-status-bar,1.75rem))]">
      <div ref={listRef} tabIndex={-1} className="flex flex-col gap-5 pb-8">
        <div className="flex flex-col gap-1">
          <h1 className="type-title-1 font-semibold leading-tight tracking-[-0.02em] text-ink">
            {t("nav.addons")}
          </h1>
          <p className="type-callout leading-snug text-ink-muted">
            {t("Addons tell VAYRA where to find what you play, subtitles and catalogs.")}
          </p>
        </div>

        <div role="tablist" className="flex gap-1 rounded-full bg-ink/[0.08] p-1">
          {tabItems.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => {
                haptic("tick");
                setTab(item.id);
              }}
              className={`flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full px-2 type-footnote font-semibold transition-colors ${
                tab === item.id
                  ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35"
                  : "text-ink-muted"
              }`}
            >
              <span className="truncate">{item.label}</span>
              {item.count !== undefined && (
                <span className="tabular-nums opacity-70">{item.count}</span>
              )}
            </button>
          ))}
        </div>

        <label
          data-search-field
          className="flex h-12 items-center gap-2.5 rounded-full border border-edge-soft/60 bg-ink/[0.08] ps-4 pe-1.5"
        >
          {link ? (
            <Link2 size={18} className="shrink-0 text-ink-subtle" />
          ) : (
            <Search size={18} className="shrink-0 text-ink-subtle" />
          )}
          <input
            type="search"
            inputMode="url"
            enterKeyHint="go"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("Search, or paste an addon link")}
            aria-label={t("Search, or paste an addon link")}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            className="h-full min-w-0 flex-1 bg-transparent type-body text-ink outline-none placeholder:text-ink-subtle [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label={t("Clear")}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-subtle active:bg-elevated"
            >
              <X size={16} strokeWidth={2.4} />
            </button>
          )}
        </label>

        {link ? (
          <InstallFromLink
            url={query.trim()}
            onInstallUrl={onInstallUrl}
            onDone={() => setQuery("")}
          />
        ) : q && tab !== "browse" ? (
          <List
            empty={t("No addon matches that.")}
            items={matches}
            render={(r) => (
              <AddonRow
                key={addonKey(r)}
                r={r}
                onOpen={onOpen}
                action={
                  tab === "installed" ? (
                    <InstalledActions r={r} onManage={onManage} />
                  ) : (
                    <InstallAction r={r} onInstall={onInstall} />
                  )
                }
              />
            )}
          />
        ) : tab === "recommended" ? (
          <>
            <ReadyCard sources={sources} loading={loading && installed.length === 0} />
            <NativeSourcesCard onSynced={onRefetch} />
            <MacAddonsImport />
            {sections.map((s) => (
              <RecommendedSection
                key={s.id}
                section={s}
                items={sectionAddons(allAddons, s.categories)}
                onOpen={onOpen}
                onInstall={onInstall}
              />
            ))}
          </>
        ) : tab === "browse" ? (
          <div className="flex flex-col gap-3">
            <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label={t("Sort community addons")}>
              {SORT_OPTIONS.map(({ id, label, Icon }) => {
                const active = browseMode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      haptic("tick");
                      setBrowseMode(id);
                    }}
                    className={`flex h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 type-footnote font-semibold transition-colors ${
                      active
                        ? "bg-accent/18 text-ink ring-1 ring-inset ring-accent/40"
                        : "bg-[#111F2C] text-ink-muted ring-1 ring-inset ring-white/8"
                    }`}
                  >
                    <Icon size={13} strokeWidth={2.4} className="text-accent" aria-hidden="true" />
                    <span>{t(label)}</span>
                  </button>
                );
              })}
            </div>

            {displayCategories.length > 0 && (
              <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label={t("Filter by category")}>
                <button
                  type="button"
                  aria-pressed={categoryFilter == null}
                  onClick={() => {
                    haptic("tick");
                    setCategoryFilter(null);
                  }}
                  className={`flex h-11 shrink-0 items-center rounded-full px-3.5 type-footnote font-semibold transition-colors ${
                    categoryFilter == null
                      ? "bg-ink text-canvas"
                      : "bg-[#111F2C] text-ink-muted ring-1 ring-inset ring-white/8"
                  }`}
                >
                  {t("All")}
                </button>
                {displayCategories.map((c) => {
                  const active = categoryFilter === c.slug;
                  return (
                    <button
                      key={c.slug}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        haptic("tick");
                        setCategoryFilter(c.slug);
                      }}
                      className={`flex h-11 shrink-0 items-center rounded-full px-3.5 type-footnote font-semibold transition-colors ${
                        active
                          ? "bg-ink text-canvas"
                          : "bg-[#111F2C] text-ink-muted ring-1 ring-inset ring-white/8"
                      }`}
                    >
                      {c.name}
                    </button>
                  );
                })}
              </div>
            )}

            <CommunityBrowseList
              mode={browseMode}
              category={q ? null : categoryFilter}
              search={q ? query.trim() : null}
              allowAdult={showAdultAddons}
              installedIds={installedIds}
              onOpen={onOpen}
              onChange={onRefetch}
            />
          </div>
        ) : installed.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl bg-elevated px-5 py-8 text-center">
            <p className="type-body font-semibold text-ink">{t("No addons installed yet")}</p>
            <p className="type-footnote text-ink-muted">
              {t("Start with a playback source from the recommendations.")}
            </p>
            <button
              type="button"
              onClick={() => setTab("recommended")}
              className="mt-1 flex h-11 items-center justify-center rounded-full bg-ink px-5 type-callout font-semibold text-canvas"
            >
              {t("See recommendations")}
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {onReorder && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    haptic("tick");
                    onReorder();
                  }}
                  className="flex h-11 shrink-0 items-center gap-2 rounded-full border border-edge-soft bg-[#111F2C] px-4 type-footnote font-semibold text-ink-muted active:bg-elevated active:text-ink"
                >
                  <ArrowUpDown size={14} strokeWidth={2.3} aria-hidden="true" />
                  <span>{t("Reorder")}</span>
                </button>
              </div>
            )}
            <List
              items={installed}
              render={(r) => (
                <InstalledAddonRow
                  key={addonKey(r)}
                  r={r}
                  onOpen={onOpen}
                  onManage={onManage}
                  onUninstall={onUninstall}
                  returnFocusRef={listRef}
                />
              )}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function ReadyCard({ sources, loading }: { sources: number; loading: boolean }) {
  const t = useT();
  if (loading) return null;
  if (sources > 0) {
    return (
      <p className="flex items-center gap-2 type-footnote font-medium text-ink-muted">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent/18 text-accent">
          <Check size={12} strokeWidth={3} />
        </span>
        {sources === 1
          ? t("1 playback source ready")
          : t("{count} playback sources ready", { count: sources })}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1 rounded-2xl bg-accent-soft p-4 ring-1 ring-accent/30">
      <p className="type-callout font-semibold text-ink">{t("Install a playback source to play")}</p>
      <p className="type-footnote leading-snug text-ink-muted">
        {t("Without one, VAYRA can show titles but has nothing to play. Torrentio with a debrid key, or a free source below.")}
      </p>
    </div>
  );
}

function RecommendedSection({
  section,
  items,
  onOpen,
  onInstall,
}: {
  section: Section;
  items: ResolvedAddon[];
  onOpen: (id: string) => void;
  onInstall: (r: ResolvedAddon) => Promise<void>;
}) {
  const t = useT();
  const [all, setAll] = useState(false);
  if (items.length === 0) return null;
  const shown = all ? items : items.slice(0, SECTION_PREVIEW);
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <h2 className="type-title-3 font-semibold tracking-[-0.01em] text-ink">{t(section.title)}</h2>
        <p className="type-footnote text-ink-subtle">{t(section.blurb)}</p>
      </div>
      <div className="flex flex-col divide-y divide-white/6 rounded-2xl bg-elevated">
        {shown.map((r) => (
          <AddonRow
            key={addonKey(r)}
            r={r}
            onOpen={onOpen}
            action={<InstallAction r={r} onInstall={onInstall} />}
          />
        ))}
      </div>
      {items.length > SECTION_PREVIEW && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="flex min-h-11 items-center self-start px-1 type-footnote font-medium text-ink-muted active:text-ink"
        >
          {all ? t("Show less") : t("Show all {count}", { count: items.length })}
        </button>
      )}
    </section>
  );
}

function List({
  items,
  render,
  empty,
}: {
  items: ResolvedAddon[];
  render: (r: ResolvedAddon) => ReactNode;
  empty?: string;
}) {
  if (items.length === 0) {
    return empty ? <p className="py-6 text-center type-callout text-ink-muted">{empty}</p> : null;
  }
  return <div className="flex flex-col divide-y divide-white/6 rounded-2xl bg-elevated">{items.map(render)}</div>;
}

function AddonRow({
  r,
  onOpen,
  action,
}: {
  r: ResolvedAddon;
  onOpen: (id: string) => void;
  action: ReactNode;
}) {
  const t = useT();
  const line = r.curated?.hero?.subtitle ?? subtitleFromManifest(r);
  const tags = (r.curated?.tags ?? [])
    .map((tag) => TAG_LABELS[tag])
    .filter((l): l is string => !!l)
    .slice(0, 2);
  return (
    <div className="flex items-center gap-3 px-3 py-3">
      <button
        type="button"
        onClick={() => onOpen(idOf(r))}
        className="flex min-w-0 flex-1 items-center gap-3 text-start active:opacity-70"
      >
        <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-raised">
          <AddonLogo
            addonId={idOf(r)}
            addonName={nameOf(r)}
            manifestLogo={r.manifest?.logo}
            size="lg"
          />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate type-callout font-semibold text-ink">{nameOf(r)}</span>
          {tags.length > 0 && (
            <span className="flex flex-wrap gap-1">
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full bg-ink/[0.08] px-2 py-0.5 type-micro font-semibold text-ink-muted"
                >
                  {t(tag)}
                </span>
              ))}
            </span>
          )}
          {line && <span className="line-clamp-2 type-footnote leading-snug text-ink-subtle">{t(line)}</span>}
        </span>
      </button>
      {action}
    </div>
  );
}

function InstallAction({
  r,
  onInstall,
}: {
  r: ResolvedAddon;
  onInstall: (r: ResolvedAddon) => Promise<void>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  if (r.installed) {
    return (
      <span
        aria-label={t("Installed")}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-success/15 text-success"
      >
        <Check size={16} strokeWidth={2.8} />
      </span>
    );
  }
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        haptic("confirm");
        setBusy(true);
        try {
          await onInstall(r);
        } finally {
          setBusy(false);
        }
      }}
      className="flex h-11 min-w-[4.75rem] shrink-0 items-center justify-center rounded-full bg-ink px-4 type-footnote font-semibold text-canvas transition-transform active:scale-95 disabled:opacity-60"
    >
      {busy ? <Loader2 size={15} className="animate-spin" /> : t("Install")}
    </button>
  );
}

function diagnosticLabelKey(result: AddonDiagnostic): string {
  switch (result) {
    case "reachable":
      return "Manifest reachable";
    case "configuration":
      return "Configuration required";
    case "access":
      return "Access denied: check your connection settings";
    case "invalid":
      return "Invalid extension manifest";
    default:
      return "Extension unavailable or timed out";
  }
}

function InstalledAddonRow({
  r,
  onOpen,
  onManage,
  onUninstall,
  returnFocusRef,
}: {
  r: ResolvedAddon;
  onOpen: (id: string) => void;
  onManage: (r: ResolvedAddon) => void;
  onUninstall?: (r: ResolvedAddon) => Promise<void>;
  returnFocusRef: React.RefObject<HTMLElement | null>;
}) {
  const t = useT();
  const [diag, setDiag] = useState<AddonDiagnostic | "testing" | null>(null);
  const pendingRef = useRef<AbortController | null>(null);
  useEffect(() => () => pendingRef.current?.abort(), [r.transportUrl]);

  const name = nameOf(r);
  const configurable =
    manifestRequiresConfiguration(r.manifest ?? undefined) ||
    Boolean(r.curated?.tags.includes("configurable"));

  const runDiagnostic = async () => {
    pendingRef.current?.abort();
    const controller = new AbortController();
    pendingRef.current = controller;
    haptic("tick");
    setDiag("testing");
    const next = await diagnoseAddon(r.transportUrl, controller.signal);
    if (!controller.signal.aborted) setDiag(next);
  };

  const handleConfigure = () => {
    haptic("tick");
    if (isAndroidTauri() && hasAndroidAddonBrowser()) {
      openInstallerViewport(
        manifestToConfigureUrl(r.transportUrl),
        name,
        r.manifest?.logo ?? null,
        idOf(r),
      );
      return;
    }
    onManage(r);
  };

  return (
    <div className="flex flex-col gap-2 px-3 py-3">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => onOpen(idOf(r))}
          className="flex min-w-0 flex-1 items-center gap-3 text-start active:opacity-70"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-raised">
            <AddonLogo
              addonId={idOf(r)}
              addonName={name}
              manifestLogo={r.manifest?.logo}
              size="lg"
            />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate type-callout font-semibold text-ink">{name}</span>
            <span className="line-clamp-1 type-footnote text-ink-subtle">
              {subtitleFromManifest(r)}
            </span>
          </span>
        </button>
        <InstalledActions r={r} onManage={onManage} showConfigure={false} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {configurable && (
          <button
            type="button"
            onClick={handleConfigure}
            aria-label={t("Configure {name}", { name })}
            className="flex h-11 items-center gap-1.5 rounded-full bg-[#0C141B]/75 px-3.5 type-footnote font-semibold text-ink-muted ring-1 ring-inset ring-white/10 active:bg-elevated active:text-ink"
          >
            <Settings2 size={14} strokeWidth={2.1} aria-hidden="true" />
            <span>{t("Configure")}</span>
          </button>
        )}
        <button
          type="button"
          disabled={diag === "testing"}
          onClick={() => void runDiagnostic()}
          className="flex h-11 items-center gap-1.5 rounded-full bg-[#0C141B]/75 px-3.5 type-footnote font-semibold text-ink-muted ring-1 ring-inset ring-white/10 active:bg-elevated active:text-ink disabled:opacity-60"
        >
          {diag === "testing" ? (
            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          ) : (
            <Activity size={14} strokeWidth={2.1} aria-hidden="true" />
          )}
          <span>{diag === "testing" ? t("Testing…") : t("Diagnostic")}</span>
        </button>
        {onUninstall && (
          <UninstallAddonButton
            name={name}
            onUninstall={() => onUninstall(r)}
            showStatus={false}
            returnFocusRef={returnFocusRef}
            className="flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full border border-edge-soft px-3.5 type-footnote font-semibold text-danger active:bg-danger/10 disabled:opacity-50"
          />
        )}
      </div>

      {diag && diag !== "testing" && (
        <p
          role="status"
          className={`type-footnote ${
            diag === "reachable"
              ? "text-success"
              : diag === "configuration"
                ? "text-accent"
                : "text-danger"
          }`}
        >
          {t(diagnosticLabelKey(diag))}
        </p>
      )}
    </div>
  );
}

function InstalledActions({
  r,
  onManage,
  showConfigure = true,
}: {
  r: ResolvedAddon;
  onManage: (r: ResolvedAddon) => void;
  showConfigure?: boolean;
}) {
  const t = useT();
  const [enabled, setEnabled] = useState(() => isAddonEnabled(r.transportUrl));
  const name = nameOf(r);
  const configurable =
    showConfigure &&
    (manifestRequiresConfiguration(r.manifest ?? undefined) ||
      Boolean(r.curated?.tags.includes("configurable")));

  return (
    <div className="flex shrink-0 items-center gap-1">
      {configurable && (
        <button
          type="button"
          onClick={() => {
            if (isAndroidTauri() && hasAndroidAddonBrowser()) {
              openInstallerViewport(
                manifestToConfigureUrl(r.transportUrl),
                name,
                r.manifest?.logo ?? null,
                idOf(r),
              );
              return;
            }
            onManage(r);
          }}
          aria-label={t("Configure {name}", { name })}
          className="flex h-11 w-11 items-center justify-center rounded-full text-ink-muted active:bg-raised"
        >
          <Settings2 size={17} strokeWidth={2} />
        </button>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={t("Use {name}", { name })}
        onClick={() => {
          haptic("tick");
          const next = !enabled;
          setEnabled(next);
          setAddonEnabled(r.transportUrl, next);
          window.dispatchEvent(
            new CustomEvent("vayra:addons-changed", { detail: { id: idOf(r), enabled: next } }),
          );
        }}
        className="flex min-h-11 items-center justify-center"
      >
        <span
          aria-hidden="true"
          className={`relative block h-7 w-12 rounded-full transition-colors duration-200 ${
            enabled ? "bg-accent" : "bg-raised"
          }`}
        >
          <span
            className={`absolute start-0 top-0.5 h-6 w-6 rounded-full shadow transition-transform duration-200 ease-out ${
              enabled ? "translate-x-[22px] bg-canvas" : "translate-x-0.5 bg-ink/85"
            }`}
          />
        </span>
      </button>
    </div>
  );
}

function InstallFromLink({
  url,
  onInstallUrl,
  onDone,
}: {
  url: string;
  onInstallUrl: (url: string) => Promise<string | null>;
  onDone: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const id = await onInstallUrl(url);
        setBusy(false);
        if (id) onDone();
      }}
      className="flex min-h-12 items-center gap-3 rounded-2xl bg-elevated p-4 text-start active:opacity-80 disabled:opacity-60"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
        {busy ? <Loader2 size={18} className="animate-spin" /> : <Link2 size={18} />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="type-callout font-semibold text-ink">{t("Install from this link")}</span>
        <span className="truncate type-footnote text-ink-subtle">{url}</span>
      </span>
      <ChevronRight size={18} className="dir-icon shrink-0 text-ink-subtle" />
    </button>
  );
}

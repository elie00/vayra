import { Check, ChevronRight, Library, Link, Sparkles, Star, TrendingUp } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AgeGateModal } from "@/components/age-gate-modal";
import { HarborLoader } from "@/components/harbor-loader";
import { openInstallerViewport } from "@/components/installer-viewport";
import { hasNativeDesktopUx, isMobileTauri } from "@/lib/platform";
import { MobileAddons } from "@/mobile/addons";
import { useScrollMemory, useView } from "@/lib/view";
import { useSettings } from "@/lib/settings";
import { useT } from "@/lib/i18n";
import { AddonsMosaicBackdrop } from "@/components/addons-mosaic-backdrop";
import { CURATED_RAILS, heroEntry } from "@/lib/addons-store/curated";
import { useAddonsCatalog, buildRail, type ResolvedAddon } from "@/lib/addons-store/store";
import { useCategories } from "@/lib/providers/stremio-addons";
import { prefetchTopAddonLogos } from "@/lib/providers/addon-logo-prefetch";
import { relatedAddons, recommendedAddons } from "@/lib/addons-store/recommend";
import { loadDisplayOrder } from "@/lib/addons-store/reorder";
import {
  fetchManifestAt,
  installFromUrl,
  loadInstalled,
  manifestRequiresConfiguration,
  manifestToConfigureUrl,
  uninstallAddon,
} from "@/lib/addon-store";
import { useAuth } from "@/lib/auth";
import streamsIcon from "@/assets/category/streams.svg";
import catalogsIcon from "@/assets/category/catalogs.svg";
import subtitlesIcon from "@/assets/category/subtitles.svg";
import animeIcon from "@/assets/category/anime.svg";
import sportsIcon from "@/assets/category/sports.svg";
import livetvIcon from "@/assets/category/livetv.svg";
import toolsIcon from "@/assets/category/tools.svg";
import adultIcon from "@/assets/category/adult.svg";
import { AddByUrlBar } from "./addons/add-by-url-bar";
import { AddonDetail } from "./addons/addon-detail";
import { AddonInstallModal } from "./addons/install-modal";
import { OrganizeAddonsPage } from "./addons/organize/page";
import { consumeAddonsTab, type Tab, type ToastInfo } from "./addons/addons-types";
import { BrowsePane } from "./addons/browse-pane";
import { DiscoverPane } from "./addons/discover-pane";
import { InstalledPane } from "./addons/installed-pane";
import { SearchBar } from "./addons/search-bar";
import { Toaster } from "./addons/toaster";
import { addonInstallMessage } from "./addons/install-feedback";

export { requestAddonsTab } from "./addons/addons-types";

void streamsIcon;
void catalogsIcon;
void subtitlesIcon;
void animeIcon;
void sportsIcon;
void livetvIcon;
void toolsIcon;
void adultIcon;

type BrowseModeId = "top" | "new" | "rising";

const BROWSE_MODES: Array<{
  id: BrowseModeId;
  label: string;
  sub: string;
  Icon: typeof Star;
}> = [
  { id: "top", label: "Top rated", sub: "By community stars", Icon: Star },
  { id: "rising", label: "Top rising", sub: "Most starred in 24 hours", Icon: TrendingUp },
  { id: "new", label: "Just added", sub: "Freshest on stremio-addons.net", Icon: Sparkles },
];

void Library;

export function AddonsView() {
  const t = useT();
  const { settings, update } = useSettings();
  const { authKey } = useAuth();
  const { byId, installedIds, loading, refetch } = useAddonsCatalog(settings.showAdultAddons);
  const { addonDetailId, openAddonDetail, goBack } = useView();
  const [tab, setTab] = useState<Tab>(() => consumeAddonsTab() ?? "discover");

  useEffect(() => {
    const requested = consumeAddonsTab();
    if (requested) setTab(requested);
    void prefetchTopAddonLogos();
    void import("@/lib/providers/stremio-addons-index").then((m) =>
      m.ensureCommunityIndex().catch(() => undefined),
    );
  }, []);
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [browseMode, setBrowseMode] = useState<BrowseModeId>("top");
  const saCategories = useCategories();
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [urlBarOpen, setUrlBarOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  useScrollMemory("addons", scrollRef);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [tab, categoryFilter]);
  useEffect(() => {
    if (!settings.showAdultAddons && categoryFilter === "nsfw") setCategoryFilter(null);
  }, [settings.showAdultAddons, categoryFilter]);
  const [query, setQuery] = useState("");
  const goToCategory = (cat: string) => {
    setCategoryFilter(cat);
    setTab("browse");
  };
  const [ageGateOpen, setAgeGateOpen] = useState(false);
  const [toast, setToast] = useState<ToastInfo | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [installModal, setInstallModal] = useState<
    | { kind: "install"; url: string }
    | { kind: "manage"; existing: { id: string; name: string; logo?: string | null; transportUrl: string } }
    | null
  >(null);
  const [reorderOpen, setReorderOpen] = useState(false);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    void import("@/lib/deep-link").then(({ onDeepLinkInstall, consumePendingDeepLink, clearPendingDeepLink }) => {
      const pending = consumePendingDeepLink();
      if (pending && !window.__harborInstallerOpen) {
        setInstallModal({ kind: "install", url: pending });
      }
      unlisten = onDeepLinkInstall((rawUrl) => {
        if (window.__harborInstallerOpen) return;
        clearPendingDeepLink();
        setInstallModal({ kind: "install", url: rawUrl });
      });
    });
    return () => {
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    const onChange = () => refetch();
    window.addEventListener("vayra:addons-changed", onChange);
    return () => window.removeEventListener("vayra:addons-changed", onChange);
  }, [refetch]);

  const showToast = (
    kind: "ok" | "error",
    text: string,
    addon?: { id: string; name: string; logo?: string | null },
  ) => {
    if (toastTimerRef.current != null) window.clearTimeout(toastTimerRef.current);
    setToast({ kind, text, addon });
    toastTimerRef.current = window.setTimeout(() => setToast(null), kind === "error" ? 5000 : 3000);
  };
  useEffect(() => () => {
    if (toastTimerRef.current != null) window.clearTimeout(toastTimerRef.current);
  }, []);

  const hero = useMemo(() => {
    const h = heroEntry();
    if (!h) return null;
    const r = byId.get(h.id);
    return r ? { entry: h, resolved: r } : null;
  }, [byId]);

  const railsData = useMemo(
    () =>
      CURATED_RAILS.map((rail) => ({
        rail,
        items: buildRail(byId, rail.id, 16),
      })).filter((r) => r.items.length > 0),
    [byId],
  );

  const allAddons = useMemo(() => [...byId.values()], [byId]);

  const installed = useMemo(() => {
    const seq = [...loadDisplayOrder(), ...loadInstalled().map((e) => e.transportUrl)];
    const rank = new Map<string, number>();
    seq.forEach((url, i) => {
      if (!rank.has(url)) rank.set(url, i);
    });
    return allAddons
      .filter((r) => r.installed)
      .sort(
        (a, b) =>
          (rank.get(a.transportUrl) ?? Number.MAX_SAFE_INTEGER) -
          (rank.get(b.transportUrl) ?? Number.MAX_SAFE_INTEGER),
      );
  }, [allAddons]);
  const trimmedQuery = query.trim();
  useEffect(() => {
    if (trimmedQuery.length > 0 && tab !== "installed") setTab("browse");
  }, [trimmedQuery, tab]);

  const onInstall = async (r: ResolvedAddon) => {
    try {
      let manifest = r.manifest ?? null;
      if (!manifest?.behaviorHints) {
        manifest = await fetchManifestAt(r.transportUrl).catch(() => manifest);
      }
      if (manifestRequiresConfiguration(manifest ?? undefined)) {
        openInstallerViewport(
          manifestToConfigureUrl(r.transportUrl),
          manifest?.name ?? r.manifest?.name ?? r.curated?.id,
          manifest?.logo ?? r.manifest?.logo ?? null,
        );
        return;
      }
      const result = await installFromUrl(r.transportUrl);
      const addon = result.addon;
      window.dispatchEvent(
        new CustomEvent("vayra:addons-changed", {
          detail: { id: addon.manifest.id, installed: true },
        }),
      );
      refetch();
      showToast(result.syncStatus === "failed" ? "error" : "ok", addonInstallMessage(result, t), {
        id: addon.manifest.id,
        name: addon.manifest.name,
        logo: addon.manifest.logo ?? r.manifest?.logo ?? null,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : t("Install failed.");
      console.warn("[addons] install failed", e);
      showToast("error", msg);
    }
  };
  const onInstallUrl = async (rawUrl: string): Promise<string | null> => {
    try {
      const result = await installFromUrl(rawUrl);
      window.dispatchEvent(
        new CustomEvent("vayra:addons-changed", {
          detail: { id: result.addon.manifest.id, installed: true },
        }),
      );
      refetch();
      showToast(
        result.syncStatus === "failed" ? "error" : "ok",
        addonInstallMessage(result, t),
        {
          id: result.addon.manifest.id,
          name: result.addon.manifest.name,
          logo: result.addon.manifest.logo ?? null,
        },
      );
      return result.addon.manifest.id;
    } catch (e) {
      const msg = e instanceof Error ? e.message : t("Install failed.");
      console.warn("[addons] installFromUrl failed", e);
      showToast("error", msg);
      return null;
    }
  };
  const onUninstall = async (r: ResolvedAddon) => {
    const id = r.manifest?.id ?? r.curated?.id;
    if (!id) return;
    try {
      await uninstallAddon(id, r.transportUrl);
      window.dispatchEvent(
        new CustomEvent("vayra:addons-changed", {
          detail: { id, installed: false },
        }),
      );
      refetch();
      showToast("ok", t("Removed"), {
        id,
        name: r.manifest?.name ?? id,
        logo: r.manifest?.logo ?? null,
      });
    } catch (e) {
      console.warn("[addons] uninstall failed", e);
      showToast("error", t("Couldn't remove. Try again."));
      throw e;
    }
  };

  if (addonDetailId) {
    const local = byId.get(addonDetailId);
    return (
      <RemoteOrLocalDetail
        addonDetailId={addonDetailId}
        local={local}
        installedIds={installedIds}
        allAddons={allAddons}
        onOpen={openAddonDetail}
        onInstall={onInstall}
        onUninstall={onUninstall}
        onInstallUrl={onInstallUrl}
        showToast={showToast}
        onCancel={goBack}
        toast={toast}
      />
    );
  }

  const overlays = (
    <>
      <Toaster toast={toast} />
      {installModal && (
        <AddonInstallModal
          mode={installModal}
          onClose={() => setInstallModal(null)}
          onInstall={async (rawUrl, opts) => {
            try {
              const result = await installFromUrl(rawUrl, opts);
              refetch();
              showToast(
                result.syncStatus === "failed" ? "error" : "ok",
                addonInstallMessage(result, t),
                {
                  id: result.addon.manifest.id,
                  name: result.addon.manifest.name,
                  logo: result.addon.manifest.logo ?? null,
                },
              );
              return result;
            } catch (e) {
              const msg = e instanceof Error ? e.message : t("Install failed.");
              showToast("error", msg);
              return null;
            }
          }}
        />
      )}
      {reorderOpen && (
        <OrganizeAddonsPage
          authKey={authKey}
          onClose={() => setReorderOpen(false)}
          onSaved={(scope) => {
            setReorderOpen(false);
            window.dispatchEvent(
              new CustomEvent("vayra:addons-changed", { detail: { reordered: true } }),
            );
            showToast(
              "ok",
              scope === "cloud"
                ? t("Addon order synced to your Stremio account")
                : t("Addon order saved on this device"),
            );
          }}
        />
      )}
    </>
  );

  const onManage = (r: ResolvedAddon) => {
    const id = r.manifest?.id ?? r.curated?.id;
    if (!id) return;
    setInstallModal({
      kind: "manage",
      existing: {
        id,
        name: r.manifest?.name ?? id,
        logo: r.manifest?.logo ?? null,
        transportUrl: r.transportUrl,
      },
    });
  };

  if (isMobileTauri()) {
    return (
      <main className="relative flex h-full flex-col overflow-hidden">
        <MobileAddons
          allAddons={allAddons}
          installed={installed}
          installedIds={installedIds}
          loading={loading}
          categories={saCategories}
          browseMode={browseMode}
          onBrowseModeChange={setBrowseMode}
          categoryFilter={categoryFilter}
          onCategoryFilterChange={setCategoryFilter}
          showAdultAddons={settings.showAdultAddons}
          onOpen={openAddonDetail}
          onInstall={onInstall}
          onInstallUrl={onInstallUrl}
          onManage={onManage}
          onUninstall={onUninstall}
          onReorder={() => setReorderOpen(true)}
          onRefetch={refetch}
        />
        {overlays}
      </main>
    );
  }

  return (
    <main className="relative flex h-full flex-col overflow-hidden">
      {tab === "discover" && <AddonsMosaicBackdrop />}
      <AgeGateModal
        open={ageGateOpen}
        onClose={() => setAgeGateOpen(false)}
        onPass={() => update({ showAdultAddons: true })}
      />
      <header
        className={`shrink-0 px-8 pb-3 sm:px-12 ${
          hasNativeDesktopUx() ? "pt-16 lg:pt-18" : "pt-20"
        }`}
      >
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <nav className="vayra-pill-track flex-wrap">
            {(["discover", "browse", "installed"] as Tab[]).map((tabId) => {
              const active = tab === tabId;
              if (tabId === "installed") {
                return (
                  <button
                    key={tabId}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTab(tabId)}
                    className={`flex h-9 items-center gap-2 rounded-lg px-3.5 text-[13px] font-semibold transition-colors ${
                      active
                        ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35"
                        : "text-ink-muted hover:bg-elevated hover:text-ink"
                    }`}
                  >
                    <Check size={14} strokeWidth={2.5} className="text-accent" />
                    <span>{t("Installed")}</span>
                    <span
                      className={`min-w-[1.4rem] rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                        active ? "bg-accent/20 text-accent" : "bg-edge text-ink-muted"
                      }`}
                    >
                      {installedIds.size}
                    </span>
                  </button>
                );
              }
              const btn = (
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setTab(tabId);
                    if (tabId === "browse") setCategoryFilter(null);
                  }}
                  className={`flex h-9 items-center rounded-lg px-4 text-[13px] font-semibold transition-colors ${
                    active
                      ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35"
                      : "text-ink-muted hover:bg-elevated hover:text-ink"
                  }`}
                >
                  {tabId === "discover" ? t("Discover") : t("Browse")}
                </button>
              );
              if (tabId === "discover") {
                return (
                  <div key={tabId} className="group relative">
                    {btn}
                    <div className="pointer-events-none invisible absolute start-0 top-full z-50 mt-2 w-80 rounded-2xl border border-edge-soft/85 bg-surface/95 px-4 py-3 text-[12.5px] leading-relaxed text-ink-muted opacity-0 shadow-[0_24px_64px_-20px_rgba(0,0,0,0.82)] backdrop-blur-2xl transition duration-150 group-hover:visible group-hover:opacity-100">
                      {t("Curated for popularity and reliability. No paid placements. Install anything else by URL on the Browse tab.")}
                    </div>
                  </div>
                );
              }
              return <span key={tabId}>{btn}</span>;
            })}
          </nav>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="min-w-0 max-w-72 flex-1">
              <SearchBar value={query} onChange={setQuery} />
            </div>
            <button
              type="button"
              aria-expanded={urlBarOpen}
              onClick={() => setUrlBarOpen((v) => !v)}
              className={`flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-[12px] font-medium transition-colors ${
                urlBarOpen
                  ? "border-accent/50 bg-accent/14 text-ink"
                  : "border-edge-soft/75 bg-surface/80 text-ink-muted hover:border-edge hover:text-ink"
              }`}
            >
              <Link size={13} strokeWidth={2.1} aria-hidden />
              {t("Add by URL")}
            </button>
            <button
              type="button"
              aria-pressed={settings.showAdultAddons}
              onClick={() => {
                if (settings.showAdultAddons) {
                  update({ showAdultAddons: false });
                } else {
                  setAgeGateOpen(true);
                }
              }}
              title={settings.showAdultAddons ? t("Hide adult addons") : t("Show adult addons")}
              className={`flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-[11.5px] font-semibold uppercase tracking-[0.14em] transition-colors ${
                settings.showAdultAddons
                  ? "border-accent/50 bg-accent/14 text-ink"
                  : "border-edge-soft/75 bg-surface/80 text-ink-subtle hover:border-edge hover:text-ink-muted"
              }`}
            >
              <span
                className={`flex h-3 w-3 items-center justify-center rounded-sm border ${
                  settings.showAdultAddons ? "border-accent bg-accent" : "border-edge"
                }`}
              >
                {settings.showAdultAddons && (
                  <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" className="text-canvas">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </span>
              <span>{t("Adult")}</span>
            </button>
            {tab === "browse" && (
              <button
                type="button"
                aria-expanded={filtersOpen}
                onClick={() => setFiltersOpen((v) => !v)}
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-edge-soft/75 bg-surface/80 px-3 text-[11.5px] font-semibold uppercase tracking-[0.14em] text-ink-subtle transition-colors hover:border-edge hover:text-ink-muted"
              >
                <ChevronRight
                  size={13}
                  strokeWidth={2.4}
                  className={`transition-transform duration-300 ${filtersOpen ? "rotate-90" : "-rotate-90"}`}
                />
                {filtersOpen ? t("Hide") : t("Filters")}
              </button>
            )}
          </div>
        </div>
        {urlBarOpen && (
          <div className="mt-3 max-w-xl">
            <AddByUrlBar onSubmit={async (raw) => { setInstallModal({ kind: "install", url: raw }); }} compact />
          </div>
        )}
        {tab === "browse" && (
          <div
            className={`grid transition-[grid-template-rows,opacity,margin-top] duration-300 ease-out ${
              filtersOpen ? "mt-3.5 grid-rows-[1fr] opacity-100" : "mt-0 grid-rows-[0fr] opacity-0"
            }`}
          >
            <div className="overflow-hidden">
              <div className="flex flex-wrap items-center gap-1.5 pb-1">
                <button
                  type="button"
                  aria-pressed={categoryFilter == null}
                  onClick={() => setCategoryFilter(null)}
                  className={`flex h-9 items-center gap-2 rounded-xl px-3.5 text-[13px] font-semibold transition-colors ${
                    categoryFilter == null
                      ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35"
                      : "border border-edge-soft/75 bg-surface/80 text-ink-muted hover:border-edge hover:bg-elevated hover:text-ink"
                  }`}
                >
                  {t("All")}
                </button>
                {saCategories.filter((c) => settings.showAdultAddons || c.slug !== "nsfw").map((c) => {
                  const active = categoryFilter === c.slug;
                  return (
                    <button
                      key={c.slug}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setCategoryFilter(c.slug)}
                      className={`flex h-9 items-center gap-2 rounded-xl px-3.5 text-[13px] font-semibold transition-colors ${
                        active
                          ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35"
                          : "border border-edge-soft/75 bg-surface/80 text-ink-muted hover:border-edge hover:bg-elevated hover:text-ink"
                      }`}
                    >
                      <span>{c.name}</span>
                    </button>
                  );
                })}
                <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-edge-soft/75" />
                <div className="vayra-pill-track">
                  {BROWSE_MODES.map((m) => {
                    const active = browseMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setBrowseMode(m.id)}
                        title={t(m.sub)}
                        className={`flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-semibold transition-colors ${
                          active
                            ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35"
                            : "text-ink-muted hover:bg-elevated hover:text-ink"
                        }`}
                      >
                        <m.Icon size={12.5} strokeWidth={2.4} className="text-accent" />
                        {t(m.label)}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}
      </header>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-8 pb-20 pt-5 sm:px-12">
        {loading && allAddons.length === 0 ? (
          <div className="flex h-full items-center justify-center py-24">
            <HarborLoader size="lg" caption={t("Loading the catalog")} keyed />
          </div>
        ) : tab === "discover" ? (
          <DiscoverPane
            hero={hero}
            rails={railsData}
            installedIds={installedIds}
            onOpen={openAddonDetail}
            onInstall={onInstall}
            onUninstall={onUninstall}
            onCategorySelect={goToCategory}
            authKey={authKey}
            onRefetch={refetch}
          />
        ) : tab === "browse" ? (
          <BrowsePane
            mode={browseMode}
            category={trimmedQuery ? null : categoryFilter}
            search={trimmedQuery || null}
            allowAdult={settings.showAdultAddons}
            installedIds={installedIds}
            onOpen={openAddonDetail}
            onRefetch={refetch}
          />
        ) : (
          <InstalledPane
            installed={installed}
            search={trimmedQuery || null}
            onOpen={openAddonDetail}
            onUninstall={onUninstall}
            onReorder={() => setReorderOpen(true)}
            onManage={onManage}
            onBrowseDiscover={() => setTab("discover")}
            onClearSearch={() => setQuery("")}
          />
        )}
      </div>
      {overlays}
    </main>
  );
}

function RemoteOrLocalDetail({
  addonDetailId,
  local,
  installedIds,
  allAddons,
  onOpen,
  onInstall,
  onUninstall,
  onInstallUrl,
  showToast,
  onCancel,
  toast,
}: {
  addonDetailId: string;
  local: ResolvedAddon | undefined;
  installedIds: Set<string>;
  allAddons: ResolvedAddon[];
  onOpen: (id: string) => void;
  onInstall: (r: ResolvedAddon) => Promise<void>;
  onUninstall: (r: ResolvedAddon) => Promise<void>;
  onInstallUrl: (rawUrl: string) => Promise<string | null>;
  showToast: (kind: "ok" | "error", text: string) => void;
  onCancel: () => void;
  toast: ToastInfo | null;
}) {
  const [remote, setRemote] = useState<ResolvedAddon | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (local) return;
    let cancelled = false;
    setRemote(null);
    setFailed(false);
    (async () => {
      const { communityFor, ensureCommunityIndex } = await import(
        "@/lib/providers/stremio-addons-index"
      );
      await ensureCommunityIndex().catch(() => undefined);
      const community = communityFor(addonDetailId);
      if (!community) {
        if (!cancelled) setFailed(true);
        return;
      }
      const { getAddon } = await import("@/lib/providers/stremio-addons");
      try {
        const d = await getAddon(community.slug);
        if (cancelled) return;
        const synthetic: ResolvedAddon = {
          manifest: d.manifest as ResolvedAddon["manifest"],
          transportUrl: d.manifestUrl,
          source: "community",
          installed: installedIds.has(addonDetailId),
        };
        setRemote(synthetic);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [addonDetailId, local, installedIds]);

  useEffect(() => {
    if (!local && failed) onCancel();
  }, [local, failed, onCancel]);

  const resolved = local ?? remote;
  const recs = useMemo(() => {
    if (!resolved) return { related: [] as ResolvedAddon[], recommended: [] as ResolvedAddon[] };
    const related = relatedAddons(resolved, allAddons, 8);
    const exclude = new Set(
      related.map((r) => r.manifest?.id ?? r.curated?.id ?? r.transportUrl),
    );
    exclude.add(addonDetailId);
    const recommended = recommendedAddons(resolved, allAddons, installedIds, exclude, 8);
    return { related, recommended };
  }, [resolved, allAddons, installedIds, addonDetailId]);
  if (!resolved) {
    return (
      <main className="flex h-full items-center justify-center bg-canvas">
        <HarborLoader />
      </main>
    );
  }
  return (
    <>
      <AddonDetail
        resolved={resolved}
        related={recs.related}
        recommended={recs.recommended}
        installedIds={installedIds}
        onOpen={onOpen}
        onInstall={() => onInstall(resolved)}
        onInstallAddon={onInstall}
        onUninstall={() => onUninstall(resolved)}
        onInstallUrl={onInstallUrl}
        showToast={showToast}
      />
      <Toaster toast={toast} />
    </>
  );
}

import { useEffect, useMemo, useState } from "react";
import { Check, Pin, Puzzle, Search, SlidersHorizontal, X } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { listBrowseCatalogs, type BrowseCatalog } from "@/lib/catalog-browse";
import { useView } from "@/lib/view";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { hasNativeDesktopUx } from "@/lib/platform";
import { CatalogShelf } from "./catalogs/catalog-shelf";
import { CatalogManageList } from "./catalogs/catalog-manage-list";
import { AddonFilterSelect } from "./catalogs/addon-filter-select";
import { CATEGORY_LABEL_KEYS } from "./catalogs/catalog-categories";
import { useCatalogList } from "./catalogs/use-catalog-list";

export function Catalogs({ active = true }: { active?: boolean }) {
  const t = useT();
  const { authKey } = useAuth();
  const { setView } = useView();
  const { settings, update } = useSettings();
  const [catalogs, setCatalogs] = useState<BrowseCatalog[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [addonFilter, setAddonFilter] = useState("all");
  const [customize, setCustomize] = useState(false);
  void active;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void listBrowseCatalogs(authKey).then((list) => {
      if (cancelled) return;
      setCatalogs(list);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [authKey]);

  const pinned = settings.catalogsPinned ?? [];
  const hidden = settings.catalogsHidden ?? [];
  const filters = useMemo(
    () => ({ query, typeFilter, addonFilter }),
    [query, typeFilter, addonFilter],
  );
  const { types, addons, filtered, pinnedCats, pinnedSet, hiddenSet, groups } = useCatalogList(
    catalogs,
    filters,
    pinned,
    hidden,
    { hideAdult: settings.hideContent.adult },
  );

  useEffect(() => {
    if (typeFilter !== "all" && !types.includes(typeFilter as (typeof types)[number])) {
      setTypeFilter("all");
    }
  }, [typeFilter, types]);

  const togglePin = (key: string) =>
    update({
      catalogsPinned: pinned.includes(key) ? pinned.filter((k) => k !== key) : [...pinned, key],
    });
  const toggleHide = (key: string) =>
    update({
      catalogsHidden: hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key],
    });
  const movePin = (key: string, dir: -1 | 1) => {
    const arr = [...pinned];
    const i = arr.indexOf(key);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    update({ catalogsPinned: arr });
  };

  const hiddenCount = useMemo(
    () => (customize ? 0 : catalogs.filter((c) => hiddenSet.has(c.key)).length),
    [customize, catalogs, hiddenSet],
  );

  return (
    <main
      className={`flex-1 overflow-y-auto px-8 pb-24 sm:px-12 ${
        hasNativeDesktopUx() ? "pt-16 lg:pt-20" : "pt-28"
      }`}
    >
      <div data-tauri-drag-region className="flex flex-col gap-8">
        <header className="flex flex-col gap-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-col gap-1.5">
              <span className="vayra-kicker">{t("Explore")}</span>
              <h1 className="mac-page-title">{t("Catalogs")}</h1>
              <p className="max-w-2xl text-[14px] leading-relaxed text-ink-muted">
                {customize
                  ? t("Choose what shows, what stays hidden, and what sits up top.")
                  : t("Everything your addons offer, shown as posters. Scroll, search, or filter to what you want.")}
              </p>
            </div>
            {!loading && catalogs.length > 0 && (
              <button
                type="button"
                aria-pressed={customize}
                onClick={() => setCustomize((v) => !v)}
                className={customize ? "mac-primary-button" : "mac-secondary-button"}
              >
                {customize ? <Check size={15} /> : <SlidersHorizontal size={15} />}
                {customize ? t("Done") : t("Customize")}
              </button>
            )}
          </div>
          <div className="vayra-header-rule" aria-hidden="true" />

          {!loading && catalogs.length > 0 && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative h-10 w-full max-w-[340px] min-w-0">
                  <Search size={15} className="absolute start-3.5 top-1/2 -translate-y-1/2 text-ink-subtle" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t("Search catalogs")}
                    aria-label={t("Search catalogs")}
                    spellCheck={false}
                    className="h-full w-full rounded-xl border border-edge/70 bg-surface/90 ps-9.5 pe-9 text-[13.5px] text-ink outline-none transition-colors placeholder:text-ink-subtle focus:border-accent/60 focus-visible:ring-2 focus-visible:ring-accent/60"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      aria-label={t("Clear")}
                      className="absolute end-2 top-1/2 flex h-6.5 w-6.5 -translate-y-1/2 items-center justify-center rounded-lg text-ink-subtle transition-colors hover:bg-elevated hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
                <div className="vayra-pill-track shrink-0">
                  <Chip label={t("All")} active={typeFilter === "all"} onClick={() => setTypeFilter("all")} />
                  {types.map((ty) => (
                    <Chip
                      key={ty}
                      label={t(CATEGORY_LABEL_KEYS[ty])}
                      active={typeFilter === ty}
                      onClick={() => setTypeFilter(ty)}
                    />
                  ))}
                </div>
                {addons.length > 1 && (
                  <AddonFilterSelect addons={addons} value={addonFilter} onChange={setAddonFilter} />
                )}
              </div>
            </div>
          )}
        </header>

        {loading ? (
          <ShelfSkeletons />
        ) : catalogs.length === 0 ? (
          <EmptyState onOpenAddons={() => setView("addons")} />
        ) : customize ? (
          filtered.length === 0 ? (
            <NoMatch />
          ) : (
            <CatalogManageList
              filtered={filtered}
              pinnedCats={pinnedCats}
              pinnedSet={pinnedSet}
              hiddenSet={hiddenSet}
              onTogglePin={togglePin}
              onToggleHide={toggleHide}
              onMovePin={movePin}
            />
          )
        ) : pinnedCats.length === 0 && groups.length === 0 ? (
          hiddenCount > 0 ? (
            <AllHidden count={hiddenCount} onCustomize={() => setCustomize(true)} />
          ) : (
            <NoMatch />
          )
        ) : (
          <>
            {pinnedCats.length > 0 && (
              <section className="flex flex-col gap-4">
                <div className="flex items-center gap-2.5">
                  <Pin size={16} className="text-accent" />
                  <h2 className="text-[15.5px] font-semibold tracking-tight text-ink">{t("Pinned")}</h2>
                  <span className="rounded-full bg-accent/14 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-accent ring-1 ring-inset ring-accent/30">
                    {pinnedCats.length}
                  </span>
                </div>
                <div className="flex flex-col gap-7">
                  {pinnedCats.map((c) => (
                    <CatalogShelf key={c.key} catalog={c} />
                  ))}
                </div>
              </section>
            )}
            {groups.map((g) => (
              <section key={g.name} className="flex flex-col gap-4">
                <div className="flex items-center gap-2.5">
                  {g.logo ? (
                    <img src={g.logo} alt="" draggable={false} className="h-6 w-6 rounded-[6px] object-contain" />
                  ) : (
                    <span className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-elevated text-[11px] font-bold text-ink-subtle ring-1 ring-edge/70">
                      {g.name.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <h2 className="text-[15.5px] font-semibold tracking-tight text-ink">{g.name}</h2>
                  <span className="rounded-full border border-edge/70 bg-surface/80 px-2 py-0.5 text-[11px] font-medium tabular-nums text-ink-subtle">
                    {g.cats.length}
                  </span>
                </div>
                <div className="flex flex-col gap-7">
                  {g.cats.map((c) => (
                    <CatalogShelf key={c.key} catalog={c} />
                  ))}
                </div>
              </section>
            ))}
          </>
        )}
      </div>
    </main>
  );
}

function Chip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`h-8 rounded-lg px-3.5 text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
        active
          ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
          : "font-medium text-ink-muted hover:bg-elevated hover:text-ink"
      }`}
    >
      {label}
    </button>
  );
}

function ShelfSkeletons() {
  return (
    <div className="flex flex-col gap-10">
      {[0, 1, 2].map((s) => (
        <div key={s} className="flex flex-col gap-3">
          <div className="h-4 w-32 animate-pulse rounded-full bg-ink/[0.08]" />
          <div className="flex gap-3 overflow-hidden">
            {[0, 1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="aspect-[2/3] w-36 shrink-0 animate-pulse rounded-xl border border-edge-soft/40 bg-elevated/70" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function NoMatch() {
  const t = useT();
  return (
    <p className="rounded-2xl border border-dashed border-edge/70 bg-surface/60 px-6 py-12 text-center text-[13.5px] text-ink-muted">
      {t("No catalogs match your search.")}
    </p>
  );
}

function AllHidden({ count, onCustomize }: { count: number; onCustomize: () => void }) {
  const t = useT();
  return (
    <div className="flex flex-col items-center gap-4 rounded-2xl border border-dashed border-edge/70 bg-surface/60 px-8 py-14 text-center">
      <p className="text-[13.5px] text-ink-muted">
        {count === 1
          ? t("You've hidden the one catalog that matched.")
          : t("You've hidden every catalog that matched.")}
      </p>
      <button
        type="button"
        onClick={onCustomize}
        className="mac-secondary-button rounded-full px-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        <SlidersHorizontal size={15} className="text-accent" />
        {t("Customize")}
      </button>
    </div>
  );
}

function EmptyState({ onOpenAddons }: { onOpenAddons: () => void }) {
  const t = useT();
  return (
    <div className="flex flex-col items-center gap-4 rounded-2xl border border-dashed border-edge/70 bg-surface/60 px-8 py-16 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-accent/25 bg-accent/12 text-accent">
        <Puzzle size={26} strokeWidth={1.7} />
      </span>
      <div className="flex flex-col gap-1">
        <h2 className="text-[17px] font-semibold text-ink">{t("No catalogs yet")}</h2>
        <p className="max-w-md text-[13px] leading-relaxed text-ink-muted">
          {t("Install a Stremio addon and its catalogs show up here as poster rails, ready to browse.")}
        </p>
      </div>
      <button
        type="button"
        onClick={onOpenAddons}
        className="mac-primary-button rounded-full px-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        {t("Browse addons")}
      </button>
    </div>
  );
}

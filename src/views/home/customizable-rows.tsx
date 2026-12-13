import { ChevronRight } from "lucide-react";
import { useMemo } from "react";
import { LazyMount } from "@/components/lazy-mount";
import { PickCard } from "@/components/pick-card";
import { Row } from "@/components/row";
import { CustomSourcesRow } from "@/components/custom-sources-row";
import { TopRankCard } from "@/components/top-rank-card";
import { LetterboxdRowMenu } from "@/components/letterboxd/letterboxd-row-menu";
import { useLetterboxd } from "@/lib/stremboxd/provider";
import { useT } from "@/lib/i18n";
import type { HomeRowCustomization } from "@/lib/home-customization";
import { useView } from "@/lib/view";
import type { HomeRow } from "./home-types";
import { RowControls } from "./row-controls";
import { watchTitleKey, type WatchedSet } from "@/lib/playback-history";
import { useSettings } from "@/lib/settings";

function metaTitleKey(meta: { id?: string }): string | null {
  const id = meta.id;
  if (!id) return null;
  if (/^tt\d+$/.test(id)) return `imdb:${id}`;
  if (id.startsWith("tmdb:")) {
    const num = Number(id.split(":")[2]);
    if (Number.isFinite(num)) return `tmdb:${num}`;
  }
  return null;
}

function isUnreleased(m: { releaseDate?: string; releaseInfo?: string }): boolean {
  if (m.releaseDate) {
    const t = Date.parse(m.releaseDate);
    if (!Number.isNaN(t)) return t > Date.now();
  }
  const yr = m.releaseInfo ? Number.parseInt(m.releaseInfo.slice(0, 4), 10) : NaN;
  if (!Number.isNaN(yr)) return yr > new Date().getFullYear();
  return false;
}

export function resolveDisplayRowTitles(
  rows: readonly Pick<HomeRow, "key" | "type" | "name">[],
  translate: (key: string) => string,
): Map<string, string> {
  const typesByTitle = new Map<string, Set<HomeRow["type"]>>();
  const baseLabels = new Map<string, string>();
  for (const row of rows) {
    const label = translate(row.name);
    baseLabels.set(row.key, label);
    const norm = label.trim().toLowerCase();
    let types = typesByTitle.get(norm);
    if (!types) {
      types = new Set();
      typesByTitle.set(norm, types);
    }
    types.add(row.type);
  }
  const out = new Map<string, string>();
  for (const row of rows) {
    const label = baseLabels.get(row.key) ?? row.name;
    const norm = label.trim().toLowerCase();
    if ((typesByTitle.get(norm)?.size ?? 0) > 1) {
      const kind = translate(row.type === "series" ? "nav.shows" : "nav.movies");
      out.set(row.key, `${label} · ${kind}`);
    } else {
      out.set(row.key, label);
    }
  }
  return out;
}

function RowTitle({ row, title }: { row: HomeRow; title: string }) {
  const t = useT();
  const { openGrid } = useView();
  const lb = useLetterboxd();
  const isLetterboxd = row.key.startsWith("letterboxd-");
  const catalogId = isLetterboxd ? row.key.replace("letterboxd-", "") : "";

  const badge = isLetterboxd ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-info/10 px-2 py-[2px] text-[10px] font-semibold uppercase tracking-wider text-info/80">
      Letterboxd
    </span>
  ) : null;

  const menu = isLetterboxd ? (
    <LetterboxdRowMenu
      canMoveUp={lb.catalogOrder.indexOf(catalogId) > 0}
      canMoveDown={lb.catalogOrder.indexOf(catalogId) < lb.catalogOrder.length - 1 && lb.catalogOrder.indexOf(catalogId) !== -1}
      hidden={lb.hiddenCatalogs.includes(catalogId)}
      onMoveUp={() => lb.moveCatalog(catalogId, -1)}
      onMoveDown={() => lb.moveCatalog(catalogId, 1)}
      onToggleHidden={() => lb.toggleHidden(catalogId)}
    />
  ) : null;

  if (!row.fetcher) return <>{title}{badge}{menu}</>;
  return (
    <button
      onClick={() =>
        openGrid({ title, fetcher: row.fetcher!, initial: row.metas })
      }
      className="group/see inline-flex items-center gap-1.5 text-ink transition-colors hover:text-ink-muted"
    >
      {title}
      {badge}
      <span className="inline-flex items-center gap-0.5 text-[12px] font-medium text-ink-subtle opacity-0 transition-opacity duration-200 group-hover/see:opacity-100">
        {t("See all")}
        <ChevronRight size={14} strokeWidth={2.4} className="dir-icon" />
      </span>
    </button>
  );
}

function RowTitleExtra({ row }: { row: HomeRow }) {
  const lb = useLetterboxd();
  const isLetterboxd = row.key.startsWith("letterboxd-");
  if (!isLetterboxd) return null;
  const catalogId = row.key.replace("letterboxd-", "");
  return (
    <LetterboxdRowMenu
      canMoveUp={lb.catalogOrder.indexOf(catalogId) > 0}
      canMoveDown={lb.catalogOrder.indexOf(catalogId) < lb.catalogOrder.length - 1 && lb.catalogOrder.indexOf(catalogId) !== -1}
      hidden={lb.hiddenCatalogs.includes(catalogId)}
      onMoveUp={() => lb.moveCatalog(catalogId, -1)}
      onMoveDown={() => lb.moveCatalog(catalogId, 1)}
      onToggleHidden={() => lb.toggleHidden(catalogId)}
    />
  );
}

export function CustomizableRows({
  rows,
  editMode,
  customization,
  orderKeys,
  onMove,
  onToggleHidden,
  onRename,
  onToggleNumerals,
  onToggleHero,
  onLoadMore,
  onDeleteCustomSource,
  onEditFolderImages,
  hideWatched,
  watchedSet,
  localWatched,
  stremioWatched,
  homeLanguages,
}: {
  rows: HomeRow[];
  editMode: boolean;
  customization: HomeRowCustomization;
  orderKeys: string[];
  onMove: (key: string, delta: -1 | 1) => void;
  onToggleHidden: (key: string) => void;
  onRename: (key: string, label: string) => void;
  onToggleNumerals: (key: string) => void;
  onToggleHero?: (key: string) => void;
  onLoadMore: (key: string) => void;
  onDeleteCustomSource?: (key: string) => void;
  onEditFolderImages?: (sourceId: string, folderId: string, cover: string, gif: string) => void;
  hideWatched?: boolean;
  watchedSet?: Set<string>;
  localWatched?: WatchedSet;
  stremioWatched?: Set<string>;
  homeLanguages?: string[];
}) {
  const t = useT();
  const { settings } = useSettings();
  const hideUnreleased = settings.hideUnreleased;
  const watchedTitleKeys = useMemo(() => {
    const out = new Set<string>();
    if (!watchedSet) return out;
    for (const k of watchedSet) {
      const parts = k.split(":");
      if (parts.length >= 2) out.add(`${parts[0]}:${parts[1]}`);
    }
    return out;
  }, [watchedSet]);
  const preparedRows = rows.flatMap((row) => {
    const hidden = customization.hidden.includes(row.key);
    if (hidden && !editMode) return [];
    let metas = row.metas.filter((m) => typeof m.id === "string");
    if (homeLanguages && homeLanguages.length > 0) {
      metas = metas.filter((m) => !m.originalLanguage || homeLanguages.includes(m.originalLanguage));
    }
    if (hideWatched) {
      metas = metas.filter((m) => {
        if (stremioWatched?.has(m.id)) return false;
        const key = metaTitleKey(m);
        if (key != null && watchedTitleKeys.has(key)) return false;
        if (localWatched) {
          if (localWatched.ids.has(m.id)) return false;
          const tk = watchTitleKey(m.name);
          if (tk && localWatched.titles.has(tk)) return false;
        }
        return true;
      });
    }
    if (hideUnreleased) metas = metas.filter((m) => !isUnreleased(m));
    if (
      (hideWatched || hideUnreleased || (homeLanguages && homeLanguages.length > 0)) &&
      metas.length === 0 &&
      !editMode &&
      !row.sourceRow
    ) {
      return [];
    }
    return [{ row, hidden, metas }];
  });
  const displayTitles = resolveDisplayRowTitles(
    preparedRows.filter((entry) => !entry.hidden).map((entry) => entry.row),
    t,
  );
  return (
    <>
      {preparedRows.map(({ row, hidden, metas }, rowIndex) => {
        const displayTitle = displayTitles.get(row.key) ?? t(row.name);
        const idx = orderKeys.indexOf(row.key);
        const eager = rowIndex < 2;
        const ranked =
          (customization.numerals ?? []).includes(row.key) && metas.length >= 10;
        let rowEl;
        if (row.sourceRow) {
          rowEl = <CustomSourcesRow sourceRow={row.sourceRow} editMode={editMode} onEditFolderImages={onEditFolderImages} />;
        } else if (ranked) {
          rowEl = (
            <Row
              title={<RowTitle row={row} title={displayTitle} />}
              titleExtra={<RowTitleExtra row={row} />}
              min={180}
              shape="rank"
              scrollKey={`home:${row.key}`}
            >
              {metas.slice(0, 10).map((m, i) => (
                <TopRankCard key={m.id} meta={m} rank={i + 1} />
              ))}
            </Row>
          );
        } else {
          rowEl = (
            <Row
              title={<RowTitle row={row} title={displayTitle} />}
              titleExtra={<RowTitleExtra row={row} />}
              scrollKey={`home:${row.key}`}
              onEndReached={row.hasMore ? () => onLoadMore(row.key) : undefined}
            >
              {metas.map((m, i) => (
                <PickCard key={`${m.id}-${i}`} meta={m} hideTitle />
              ))}
            </Row>
          );
        }
        return (
          <div
            key={row.key}
            data-scroll-anchor={`row:${row.key}`}
          >
            {editMode && (
              <RowControls
                name={row.name}
                hidden={hidden}
                canMoveUp={idx > 0}
                canMoveDown={idx >= 0 && idx < orderKeys.length - 1}
                onMoveUp={() => onMove(row.key, -1)}
                onMoveDown={() => onMove(row.key, 1)}
                onToggleHidden={() => onToggleHidden(row.key)}
                onRename={(label) => onRename(row.key, label)}
                onResetName={() => onRename(row.key, "")}
                isRenamed={row.key in customization.renamed}
                numeralsActive={(customization.numerals ?? []).includes(row.key)}
                canNumerals={row.metas.length >= 10}
                onToggleNumerals={() => onToggleNumerals(row.key)}
                heroActive={customization.heroSource === row.key}
                canHero={row.metas.some((m) => m.background || m.poster)}
                onToggleHero={() => onToggleHero?.(row.key)}
                onDelete={row.sourceRow ? () => onDeleteCustomSource?.(row.key) : undefined}
              />
            )}
            {!hidden && (eager ? rowEl : <LazyMount minHeight={340}>{rowEl}</LazyMount>)}
          </div>
        );
      })}
    </>
  );
}

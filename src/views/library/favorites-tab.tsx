import { Heart } from "lucide-react";
import { useMemo, useState } from "react";
import type { Meta } from "@/lib/cinemeta";
import { useT } from "@/lib/i18n";
import { useOptionalMediaFavorites } from "@/lib/media-favorites";
import { applyFilter, countByType, FilterBar, WatchlistCard, type TypeKey } from "./shared";

export function FavoritesTab() {
  const t = useT();
  const store = useOptionalMediaFavorites();
  const [type, setType] = useState<TypeKey>("all");
  const [query, setQuery] = useState("");

  const entries = useMemo(() => {
    if (!store) return [];
    return [...store.items.values()]
      .sort((a, b) => b.addedAt - a.addedAt)
      .map((entry) => ({
        entry,
        meta: {
          id: entry.id,
          type: entry.type,
          name: entry.name || entry.id,
          poster: entry.poster,
        } satisfies Meta,
      }));
  }, [store]);

  const counts = useMemo(() => countByType(entries), [entries]);
  const visible = useMemo(() => applyFilter(entries, type, query), [entries, type, query]);

  if (entries.length === 0) {
    return (
      <div className="vayra-surface flex flex-col items-center gap-3.5 px-6 py-12 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-accent/25 bg-accent/12 text-accent">
          <Heart size={24} strokeWidth={1.8} />
        </span>
        <div className="flex flex-col gap-1">
          <h2 className="text-[16px] font-semibold text-ink">{t("No favorites yet")}</h2>
          <p className="max-w-md text-[13px] leading-relaxed text-ink-muted">
            {t("Save your favorite movies, series, and anime to find them here.")}
          </p>
        </div>
      </div>
    );
  }

  return (
    <section className="flex flex-col gap-4">
      <FilterBar type={type} setType={setType} query={query} setQuery={setQuery} counts={counts} />

      {visible.length === 0 ? (
        <div className="vayra-surface flex flex-col items-center gap-3.5 px-6 py-12 text-center">
          <p className="text-[14px] text-ink-muted">{t("No matches for these filters.")}</p>
          <button
            type="button"
            className="mac-secondary-button"
            onClick={() => {
              setType("all");
              setQuery("");
            }}
          >
            {t("Clear filters")}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(145px,1fr))] gap-4">
          {visible.map(({ entry, meta }) => (
            <WatchlistCard
              key={entry.id}
              meta={meta}
              onRemove={
                store
                  ? () =>
                      store.toggle({
                        id: entry.id,
                        type: entry.type,
                        name: entry.name,
                        poster: entry.poster,
                      })
                  : undefined
              }
            />
          ))}
        </div>
      )}
    </section>
  );
}

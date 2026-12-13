import { useEffect, useRef, useState } from "react";
import type { Meta } from "@/lib/cinemeta";
import { FeedShelf } from "@/components/feed-shelf";
import { browseFetcher, type BrowseCatalog } from "@/lib/catalog-browse";
import { useView } from "@/lib/view";
import { useT } from "@/lib/i18n";
import {
  CATEGORY_LABEL_KEYS,
  localizeCatalogTitle,
  normalizeCatalogCategory,
} from "./catalog-categories";

export function CatalogShelf({ catalog }: { catalog: BrowseCatalog }) {
  const { openGrid } = useView();
  const t = useT();
  const [items, setItems] = useState<Meta[] | null>(null);
  const pageRef = useRef(1);
  const startedRef = useRef(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setItems(null);
    startedRef.current = false;
    pageRef.current = 1;
    const el = ref.current;
    if (!el) return;
    const load = () => {
      if (startedRef.current) return;
      startedRef.current = true;
      void browseFetcher(catalog, null)(1)
        .then((list) => setItems(list))
        .catch(() => setItems([]));
    };
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) load();
      },
      { rootMargin: "700px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [catalog, catalog.key]);

  const loadMore = () => {
    const next = pageRef.current + 1;
    void browseFetcher(catalog, null)(next)
      .then((list) => {
        if (list.length === 0) return;
        pageRef.current = next;
        setItems((prev) => [...(prev ?? []), ...list]);
      })
      .catch(() => {});
  };

  const cat = normalizeCatalogCategory(catalog);
  const kicker = cat ? t(CATEGORY_LABEL_KEYS[cat]) : t("Catalog");
  const title = localizeCatalogTitle(catalog.name, t);

  return (
    <div ref={ref}>
      <FeedShelf
        shelf={{
          id: catalog.key,
          title,
          kicker,
        }}
        items={items}
        onEndReached={loadMore}
        scrollKey={`catalogs:${catalog.key}`}
        onViewAll={() =>
          openGrid({
            title,
            fetcher: browseFetcher(catalog, null),
            initial: items ?? undefined,
          })
        }
      />
    </div>
  );
}

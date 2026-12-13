import { useMemo } from "react";
import type { BrowseCatalog } from "@/lib/catalog-browse";
import {
  CANONICAL_CATEGORIES,
  isAdultCatalog,
  normalizeCatalogCategory,
  type CanonicalCatalogCategory,
} from "./catalog-categories";

export type AddonGroup = { name: string; logo?: string; cats: BrowseCatalog[] };
export type AddonRef = { name: string; logo?: string; count: number };

export type CatalogFilters = { query: string; typeFilter: string; addonFilter: string };
export type CatalogListOptions = { hideAdult?: boolean };

export function filterAndGroupCatalogs(
  catalogs: BrowseCatalog[],
  filters: CatalogFilters,
  pinned: string[],
  hidden: string[],
  options: CatalogListOptions = {},
) {
  const safeCatalogs = options.hideAdult
    ? catalogs.filter((c) => !isAdultCatalog(c))
    : catalogs;

  const presentCats = new Set<CanonicalCatalogCategory>();
  for (const c of safeCatalogs) {
    const cat = normalizeCatalogCategory(c);
    if (cat) presentCats.add(cat);
  }
  const types = CANONICAL_CATEGORIES.filter((cat) => presentCats.has(cat));

  const addonMap = new Map<string, AddonRef>();
  for (const c of safeCatalogs) {
    const cur = addonMap.get(c.addonName);
    if (cur) cur.count += 1;
    else addonMap.set(c.addonName, { name: c.addonName, logo: c.addonLogo, count: 1 });
  }
  const addons = [...addonMap.values()];

  const q = filters.query.trim().toLowerCase();
  const filtered = safeCatalogs.filter((c) => {
    if (filters.typeFilter !== "all" && normalizeCatalogCategory(c) !== filters.typeFilter) {
      return false;
    }
    if (filters.addonFilter !== "all" && c.addonName !== filters.addonFilter) return false;
    if (q && !`${c.name} ${c.addonName}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const pinnedSet = new Set(pinned);
  const hiddenSet = new Set(hidden);

  const byKey = new Map(filtered.map((c) => [c.key, c] as const));
  const pinnedCats = pinned.map((k) => byKey.get(k)).filter((c): c is BrowseCatalog => !!c);

  const groupMap = new Map<string, AddonGroup>();
  for (const c of filtered) {
    if (pinnedSet.has(c.key) || hiddenSet.has(c.key)) continue;
    let g = groupMap.get(c.addonName);
    if (!g) {
      g = { name: c.addonName, logo: c.addonLogo, cats: [] };
      groupMap.set(c.addonName, g);
    }
    g.cats.push(c);
  }
  const groups = [...groupMap.values()];

  return { types, addons, filtered, pinnedCats, pinnedSet, hiddenSet, groups };
}

export function useCatalogList(
  catalogs: BrowseCatalog[],
  filters: CatalogFilters,
  pinned: string[],
  hidden: string[],
  options?: CatalogListOptions,
) {
  const hideAdult = Boolean(options?.hideAdult);
  return useMemo(
    () => filterAndGroupCatalogs(catalogs, filters, pinned, hidden, { hideAdult }),
    [catalogs, filters, pinned, hidden, hideAdult],
  );
}

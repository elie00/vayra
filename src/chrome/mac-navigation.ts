import type { View } from "@/lib/view";

export const MAC_PRIMARY_VIEWS = ["home", "discover"] as const;
export const MAC_EXPLORE_CORE_VIEWS = ["movies", "shows", "anime", "catalogs"] as const;
export const MAC_EXPLORE_EXTRA_VIEWS = ["kids", "vod"] as const;
export const MAC_EXPLORE_VIEWS = [
  "discover",
  ...MAC_EXPLORE_CORE_VIEWS,
  ...MAC_EXPLORE_EXTRA_VIEWS,
] as const;
export const MAC_SECONDARY_VIEWS = ["calendar", "salons", "settings"] as const;

export function isExploreView(view: string): boolean {
  return (MAC_EXPLORE_VIEWS as readonly string[]).includes(view);
}
export function isLibraryView(view: string): boolean {
  return view === "library" || view === "downloads" || view === "stats";
}
export function sanitizeMacPins(value: unknown): View[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is View => typeof id === "string" && id !== "discover" && isExploreView(id)))];
}

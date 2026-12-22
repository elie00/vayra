import type { LumaResumeEntry } from "./luma/types";
import type { LibraryItem } from "./stremio";

export type UnifiedResume = { kind: "local"; entry: LumaResumeEntry; at: number } | { kind: "connected"; item: LibraryItem; at: number };

/** Presentation-only merge: never delete history from either authority. */
export function unifiedResumes(local: LumaResumeEntry[], connected: LibraryItem[]): UnifiedResume[] {
  const titleKey = (title: string, type: string) => `${type === "movie" ? "movie" : "series"}:${title.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "")}`;
  const candidates: UnifiedResume[] = [
    ...local.map((entry): UnifiedResume => ({ kind: "local", entry, at: entry.updatedAt })),
    ...connected.map((item): UnifiedResume => ({ kind: "connected", item, at: Date.parse(item.state?.lastWatched ?? item._mtime) || 0 })),
  ];
  candidates.sort((a, b) => {
    if (b.at !== a.at) return b.at - a.at;
    if (a.kind === "connected" && a.item.upNext && b.kind !== "connected") return -1;
    if (b.kind === "connected" && b.item.upNext && a.kind !== "connected") return 1;
    return a.kind === b.kind ? 0 : a.kind === "local" ? -1 : 1;
  });
  const ids = new Set<string>();
  const names = new Map<string, boolean>();
  return candidates.filter((candidate) => {
    const id = candidate.kind === "local" ? (candidate.entry.ref.kind === "catalog" ? candidate.entry.ref.metaId : `local:${candidate.entry.ref.entryId}`) : candidate.item._id;
    const title = candidate.kind === "local" ? candidate.entry.presentation.title : candidate.item.name;
    const type = candidate.kind === "local" ? candidate.entry.ref.mediaType : candidate.item.type;
    const name = titleKey(title, type);
    // Do not merge two catalogue works solely because their titles match.
    const file = candidate.kind === "local" && candidate.entry.ref.kind === "local-library";
    const key = (type === "movie" ? "movie:" : "series:") + id;
    if (ids.has(key) || (title.trim() && names.has(name) && names.get(name) !== file)) return false;
    ids.add(key);
    if (title.trim()) names.set(name, file);
    return true;
  });
}

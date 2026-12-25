import type { Meta } from "@/lib/cinemeta";
import type { TmdbDetail } from "@/lib/providers/tmdb";
import type { LumaDocumentV1 } from "@/lib/luma/types";
import { resumeChangedAt } from "@/lib/resume";

/** Use the same identity for loading and saving. A matching title is never proof
 * that two releases are the same work. Include clears to prevent stale rewinds. */
export function detailPlaybackId(
  meta: Pick<Meta, "id" | "type">,
  detail: Pick<TmdbDetail, "kind" | "id" | "imdbId"> | null | undefined,
  episode: { season: number; episode: number } | undefined,
  doc: Pick<LumaDocumentV1, "preferences" | "resumes" | "completed">,
): string {
  if (!detail || !detail.imdbId || !/^tt\d+$/.test(detail.imdbId) ||
      !Number.isSafeInteger(detail.id) || detail.id <= 0 ||
      !doc.preferences.rememberActivity) return meta.id;
  const series = detail.kind === "tv";
  if (meta.type !== (series ? "series" : "movie") || series !== !!episode) return meta.id;
  const tmdb = `tmdb:${detail.kind}:${detail.id}`;
  if (meta.id !== tmdb && meta.id !== detail.imdbId) return meta.id;
  const alias = meta.id === tmdb ? detail.imdbId : tmdb;
  const latest = (id: string) => {
    let at = resumeChangedAt(id, episode?.season, episode?.episode);
    for (const { ref, updatedAt } of [...doc.resumes, ...(doc.completed ?? [])]) {
      if (ref.kind !== "catalog" || ref.metaId !== id ||
          ref.episode?.season !== episode?.season || ref.episode?.episode !== episode?.episode) continue;
      if (updatedAt > at && updatedAt <= Date.now() + 300_000) at = updatedAt;
    }
    return at;
  };
  return latest(alias) > latest(meta.id) ? alias : meta.id;
}

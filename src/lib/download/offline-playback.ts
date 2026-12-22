import { invoke } from "@tauri-apps/api/core";
import { resumeChangedAt } from "@/lib/resume";
import { readPlayerPrefs } from "@/lib/player-prefs";
import type { Meta } from "@/lib/cinemeta";
import { formatPlayerTitleInfo, parseEpisodeSubtitleMeta } from "@/lib/player/episode-display";
import type { PlayEpisode, PlayerSrc } from "@/lib/view";
import type { DownloadItem } from "./downloads-store";

function normalizeAlias(id?: string | null): string {
  return (id ?? "").trim().toLowerCase();
}

function downloadMatchesMetaId(
  item: Pick<DownloadItem, "metaId" | "aliases">,
  metaId: string,
  aliases?: readonly (string | null | undefined)[],
): boolean {
  const candidates = new Set<string>();
  const primary = normalizeAlias(metaId);
  if (primary) candidates.add(primary);
  for (const a of aliases ?? []) {
    const n = normalizeAlias(a);
    if (n) candidates.add(n);
  }
  if (candidates.size === 0) return false;
  if (candidates.has(normalizeAlias(item.metaId))) return true;
  for (const a of item.aliases ?? []) {
    if (candidates.has(normalizeAlias(a))) return true;
  }
  return false;
}

export function completedDownloadFor(
  items: readonly DownloadItem[],
  metaId: string,
  episode?: PlayEpisode,
  aliases?: readonly (string | null | undefined)[],
): DownloadItem | undefined {
  return items.find((d) => downloadMatchesMetaId(d, metaId, aliases) && d.status === "done" && d.receivedBytes > 0 &&
    !d.path.toLowerCase().endsWith(".part") && (d.totalBytes == null || d.totalBytes === d.receivedBytes) &&
    (episode ? d.season === episode.season && d.episode === episode.episode : d.season == null && d.episode == null));
}

export async function validatedDownloadSource(
  item: DownloadItem,
  meta?: Meta,
  episode?: PlayEpisode,
  aliases?: readonly (string | null | undefined)[],
): Promise<PlayerSrc | null> {
  if (meta && !downloadMatchesMetaId(item, meta.id, aliases)) return null;
  if (episode && (episode.season !== item.season || episode.episode !== item.episode)) return null;
  if (item.status !== "done" || item.path.toLowerCase().endsWith(".part") || item.receivedBytes <= 0) return null;
  const expectedBytes = item.totalBytes ?? item.receivedBytes;
  if (expectedBytes !== item.receivedBytes) return null;
  const valid = await invoke<boolean>("download_file_valid", { path: item.path, expectedBytes, stamp: item.receipt?.file ?? null }).catch(() => false);
  if (!valid) return null;
  const parsedSub = parseEpisodeSubtitleMeta(item.subtitle);
  const baseEpisode: PlayEpisode | undefined =
    episode ??
    (item.season != null && item.episode != null
      ? { season: item.season, episode: item.episode }
      : undefined);
  const resolvedEpisode: PlayEpisode | undefined = baseEpisode
    ? {
        ...baseEpisode,
        name: baseEpisode.name || parsedSub?.name,
        imdbSeason:
          baseEpisode.imdbSeason ??
          (parsedSub?.season != null && parsedSub.season !== baseEpisode.season
            ? parsedSub.season
            : undefined),
        imdbEpisode:
          baseEpisode.imdbEpisode ??
          (parsedSub?.episode != null && parsedSub.episode !== baseEpisode.episode
            ? parsedSub.episode
            : undefined),
      }
    : undefined;
  const resolvedMeta =
    meta ?? {
      id: item.metaId,
      name: item.title,
      type: resolvedEpisode == null ? "movie" : "series",
      poster: item.poster ?? undefined,
    };
  // Only follow a catalog link already attached to this validated copy.
  // Keep anime/local numbering untouched. Use the same key for the reader,
  // autosave and language choices, including an explicit deletion/restart.
  const candidates = [...new Set([item.metaId, ...(item.aliases ?? []), resolvedMeta.id])];
  const catalogIds = candidates.filter((id) => /^(?:tt[0-9]+|tmdb:(?:(?:tv|movie):)?[0-9]+)$/.test(id));
  const imdb = [item.metaId, ...(item.aliases ?? [])].find((key) => /^tt[0-9]+$/.test(key));
  let id = resolvedMeta.id;
  if (imdb && catalogIds.includes(id) && catalogIds.includes(item.metaId)) {
    const rank = (key: string) => ({
      key,
      at: resumeChangedAt(key, resolvedEpisode?.season, resolvedEpisode?.episode),
      prefs: readPlayerPrefs(key)?.languageUpdatedAt ?? 0,
    });
    id = catalogIds.map(rank).sort((a, b) =>
      b.at - a.at || b.prefs - a.prefs || Number(b.key === imdb) - Number(a.key === imdb),
    )[0].key;
  }
  return {
    meta: id === resolvedMeta.id ? resolvedMeta : { ...resolvedMeta, id },
    ...(imdb && catalogIds.includes(id) && catalogIds.includes(item.metaId)
      ? { imdbId: imdb, imdbIdVerified: true } : {}),
    episode: resolvedEpisode,
    url: item.path,
    ...formatPlayerTitleInfo(item.title, item.subtitle ?? undefined, resolvedEpisode),
    subtitles: item.subtitles?.length
      ? item.subtitles.map((s) => ({
          id: s.id,
          url: s.localPath || s.url,
          lang: s.lang,
        }))
      : undefined,
    notWebReady: true,
    resume: true,
  };
}

/** A stale receipt for the first copy must not hide another valid download. */
export async function playableDownload(
  items: readonly DownloadItem[],
  meta: Meta,
  episode?: PlayEpisode,
  aliases?: readonly (string | null | undefined)[],
) {
  const metaImdb = (meta as { imdb_id?: string }).imdb_id;
  const mergedAliases = metaImdb ? [...(aliases ?? []), metaImdb] : aliases;
  for (const item of items) {
    if (!completedDownloadFor([item], meta.id, episode, mergedAliases)) continue;
    const source = await validatedDownloadSource(item, meta, episode, mergedAliases);
    if (source) return source;
  }
  return null;
}

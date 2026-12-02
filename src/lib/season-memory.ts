const SERIES_KEY_PREFIX = "vayra.detail.season.";
const ANIME_SEASON_KEY_PREFIX = "vayra.detail.anime-season.";
const ANIME_ENTRY_KEY_PREFIX = "vayra.detail.anime-entry.";

const seriesSeasons = new Map<string, number>();
const animeSeasonKeys = new Map<string, string>();
const animeEntryIds = new Map<string, string>();

function readSession(key: string): string | null {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeSession(key: string, val: string): void {
  try {
    if (typeof sessionStorage !== "undefined") sessionStorage.setItem(key, val);
  } catch {}
}

export function rememberSeriesSeason(metaId: string, season: number): void {
  if (!metaId || !Number.isFinite(season)) return;
  seriesSeasons.set(metaId, season);
  writeSession(`${SERIES_KEY_PREFIX}${metaId}`, String(season));
}

export function recallSeriesSeason(metaId: string): number | null {
  if (!metaId) return null;
  const mem = seriesSeasons.get(metaId);
  if (mem != null && Number.isFinite(mem)) return mem;
  const raw = readSession(`${SERIES_KEY_PREFIX}${metaId}`);
  if (raw == null) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  seriesSeasons.set(metaId, n);
  return n;
}

export function rememberAnimeSeasonKey(metaId: string, key: string): void {
  if (!metaId || !key) return;
  animeSeasonKeys.set(metaId, key);
  writeSession(`${ANIME_SEASON_KEY_PREFIX}${metaId}`, key);
}

export function recallAnimeSeasonKey(metaId: string): string | null {
  if (!metaId) return null;
  const mem = animeSeasonKeys.get(metaId);
  if (mem != null) return mem;
  const raw = readSession(`${ANIME_SEASON_KEY_PREFIX}${metaId}`);
  if (!raw) return null;
  animeSeasonKeys.set(metaId, raw);
  return raw;
}

export function rememberAnimeEntryId(metaId: string, entryId: string): void {
  if (!metaId || !entryId) return;
  animeEntryIds.set(metaId, entryId);
  writeSession(`${ANIME_ENTRY_KEY_PREFIX}${metaId}`, entryId);
}

export function recallAnimeEntryId(metaId: string): string | null {
  if (!metaId) return null;
  const mem = animeEntryIds.get(metaId);
  if (mem != null) return mem;
  const raw = readSession(`${ANIME_ENTRY_KEY_PREFIX}${metaId}`);
  if (!raw) return null;
  animeEntryIds.set(metaId, raw);
  return raw;
}

export function clearSeasonMemoryForTest(): void {
  seriesSeasons.clear();
  animeSeasonKeys.clear();
  animeEntryIds.clear();
  try {
    if (typeof sessionStorage !== "undefined") {
      for (const k of Object.keys(sessionStorage)) {
        if (
          k.startsWith(SERIES_KEY_PREFIX) ||
          k.startsWith(ANIME_SEASON_KEY_PREFIX) ||
          k.startsWith(ANIME_ENTRY_KEY_PREFIX)
        ) {
          sessionStorage.removeItem(k);
        }
      }
    }
  } catch {}
}

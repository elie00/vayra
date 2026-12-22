import { viewingKey } from "@/lib/active-profile-id";
const STORAGE_KEY = "harbor.player.prefs.v1";
const MAX_ENTRIES = 200;

export type MediaCategory = "anime" | "series" | "movie";

export type DelayScope = {
  season?: number | null;
  episode?: number | null;
  edition?: string | null;
};

export type PerShowPrefs = {
  rate?: number;
  subDelaySec?: number;
  audioDelaySec?: number;
  audioLang?: string;
  subLang?: string;
  subsOff?: boolean;
  languageUpdatedAt?: number;
  updatedAt: number;
};

type Store = Record<string, PerShowPrefs>;

let cacheKey = "";
let cache: Store | null = null;

export function resetPlayerPrefsCache(): void {
  cacheKey = "";
  cache = null;
}

export function categoryForMeta(meta: {
  id?: string | null;
  type?: string | null;
  genres?: string[] | null;
}): MediaCategory {
  const id = meta.id ?? "";
  const type = (meta.type ?? "").toLowerCase();
  if (
    type === "anime" ||
    /^(kitsu|mal|anilist|anidb):/i.test(id) ||
    (meta.genres ?? []).some((g) => g.toLowerCase() === "anime")
  ) {
    return "anime";
  }
  if (type === "series" || type === "tv" || type === "show") return "series";
  return "movie";
}

function normalizeEditionKey(edition?: string | null): string {
  if (!edition) return "";
  return edition.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function episodePrefsKey(metaId: string, scope?: DelayScope): string {
  if (!metaId) return "";
  const parts = [metaId];
  if (typeof scope?.season === "number" && typeof scope?.episode === "number") {
    parts.push(`s${scope.season}e${scope.episode}`);
  }
  const ed = normalizeEditionKey(scope?.edition);
  if (ed) parts.push(`ed:${ed}`);
  return parts.join("|");
}

function loadStore(): Store {
  const key = viewingKey(STORAGE_KEY);
  if (cache && key === cacheKey) return cache;
  cacheKey = key;
  try {
    const raw = localStorage.getItem(key);
    cache = raw ? (JSON.parse(raw) as Store) : {};
  } catch {
    cache = {};
  }
  return cache;
}

function persistStore(): void {
  if (!cache) return;
  const entries = Object.entries(cache);
  if (entries.length > MAX_ENTRIES) {
    entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    cache = Object.fromEntries(entries.slice(0, MAX_ENTRIES));
  }
  try {
    localStorage.setItem(viewingKey(STORAGE_KEY), JSON.stringify(cache));
  } catch {
    /* ignore */
  }
}

export function readPlayerPrefs(metaId: string): PerShowPrefs | null {
  if (!metaId) return null;
  const store = loadStore();
  return store[metaId] ?? null;
}

export function writePlayerPrefs(metaId: string, patch: Partial<PerShowPrefs>): void {
  if (!metaId) return;
  const store = loadStore();
  const prev = store[metaId] ?? { updatedAt: 0 };
  const now = Date.now();
  const languages = patch.audioLang != null || patch.subLang != null || patch.subsOff != null;
  store[metaId] = { ...prev, ...patch, updatedAt: now,
    ...(languages ? { languageUpdatedAt: now } : {}) };
  persistStore();
}

export function clearPlayerPrefs(metaId: string): void {
  if (!metaId) return;
  const store = loadStore();
  delete store[metaId];
  persistStore();
}

export function readCategoryPrefs(category: MediaCategory): PerShowPrefs | null {
  return readPlayerPrefs(`cat:${category}`);
}

export function writeCategoryPrefs(category: MediaCategory, patch: Partial<PerShowPrefs>): void {
  writePlayerPrefs(`cat:${category}`, patch);
}

/**
 * Timing offsets (subDelaySec / audioDelaySec) belong to the specific episode
 * or edition file rather than the whole series, so syncing S1E1 by +250ms
 * never shifts S1E2. Movies without an edition fall back to the title key.
 */
export function readEpisodeDelayPrefs(
  metaId: string,
  scope?: DelayScope,
): Pick<PerShowPrefs, "subDelaySec" | "audioDelaySec"> | null {
  if (!metaId) return null;
  const scopedKey = episodePrefsKey(metaId, scope);
  const scoped = readPlayerPrefs(scopedKey);
  if (scoped && (scoped.subDelaySec !== undefined || scoped.audioDelaySec !== undefined)) {
    return {
      ...(scoped.subDelaySec !== undefined ? { subDelaySec: scoped.subDelaySec } : {}),
      ...(scoped.audioDelaySec !== undefined ? { audioDelaySec: scoped.audioDelaySec } : {}),
    };
  }
  // If edition was set, fall back to the episode-only key before giving up.
  if (scope?.edition) {
    const epOnlyKey = episodePrefsKey(metaId, { season: scope.season, episode: scope.episode });
    if (epOnlyKey !== scopedKey) {
      const epOnly = readPlayerPrefs(epOnlyKey);
      if (epOnly && (epOnly.subDelaySec !== undefined || epOnly.audioDelaySec !== undefined)) {
        return {
          ...(epOnly.subDelaySec !== undefined ? { subDelaySec: epOnly.subDelaySec } : {}),
          ...(epOnly.audioDelaySec !== undefined ? { audioDelaySec: epOnly.audioDelaySec } : {}),
        };
      }
    }
  }
  // Only fall back to legacy title-level timing when not targeting a specific episode.
  const hasEpisode = typeof scope?.season === "number" && typeof scope?.episode === "number";
  if (!hasEpisode && scopedKey !== metaId) {
    const legacy = readPlayerPrefs(metaId);
    if (legacy && (legacy.subDelaySec !== undefined || legacy.audioDelaySec !== undefined)) {
      return {
        ...(legacy.subDelaySec !== undefined ? { subDelaySec: legacy.subDelaySec } : {}),
        ...(legacy.audioDelaySec !== undefined ? { audioDelaySec: legacy.audioDelaySec } : {}),
      };
    }
  }
  return null;
}

export function writeEpisodeDelayPrefs(
  metaId: string,
  patch: Pick<PerShowPrefs, "subDelaySec" | "audioDelaySec">,
  scope?: DelayScope,
): void {
  if (!metaId) return;
  const key = episodePrefsKey(metaId, scope);
  writePlayerPrefs(key, patch);
}

export type ResolvedPlayerPrefs = {
  rate?: number;
  subDelaySec?: number;
  audioDelaySec?: number;
  audioLang?: string;
  subLang?: string;
  subsOff?: boolean;
};

/**
 * 5-level preference cascade (Profile defaults are applied by the caller):
 *   Category (anime/series/movie) -> Series/Title -> Episode/Edition (delays) -> Temporary session.
 */
export function resolveEffectivePrefs(ctx: {
  metaId: string;
  category?: MediaCategory;
  season?: number | null;
  episode?: number | null;
  edition?: string | null;
  session?: Partial<PerShowPrefs> | null;
}): ResolvedPlayerPrefs {
  const cat = ctx.category ? readCategoryPrefs(ctx.category) : null;
  const show = readPlayerPrefs(ctx.metaId);
  const epDelay = readEpisodeDelayPrefs(ctx.metaId, {
    season: ctx.season,
    episode: ctx.episode,
    edition: ctx.edition,
  });
  const sess = ctx.session ?? null;

  const hasEpisode = typeof ctx.season === "number" && typeof ctx.episode === "number";
  // Episode timing never inherits a show-level delay (prevents S1E1 delay leaking to S1E2).
  const subDelaySec =
    sess?.subDelaySec ??
    epDelay?.subDelaySec ??
    (hasEpisode ? undefined : show?.subDelaySec);
  const audioDelaySec =
    sess?.audioDelaySec ??
    epDelay?.audioDelaySec ??
    (hasEpisode ? undefined : show?.audioDelaySec);

  return {
    rate: sess?.rate ?? show?.rate ?? cat?.rate,
    audioLang: sess?.audioLang ?? show?.audioLang ?? cat?.audioLang,
    subLang: sess?.subLang ?? show?.subLang ?? cat?.subLang,
    subsOff: sess?.subsOff ?? show?.subsOff ?? cat?.subsOff,
    subDelaySec,
    audioDelaySec,
  };
}

export type LanguageChoice = Pick<PerShowPrefs, "audioLang" | "subLang" | "subsOff" | "languageUpdatedAt">;

function languages(prefs: LanguageChoice): LanguageChoice {
  const valid = (value?: string) => value && /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$/i.test(value);
  return {
    ...(valid(prefs.audioLang) ? { audioLang: prefs.audioLang } : {}),
    ...(valid(prefs.subLang) ? { subLang: prefs.subLang } : {}),
    ...(typeof prefs.subsOff === "boolean" ? { subsOff: prefs.subsOff } : {}),
  };
}

export function portableLanguages(metaId: string): LanguageChoice {
  const prefs = readPlayerPrefs(metaId);
  if (!prefs) return {};
  const choice = languages(prefs);
  return Object.keys(choice).length ? { ...choice, languageUpdatedAt: prefs.languageUpdatedAt ?? prefs.updatedAt } : {};
}

export function importLanguages(metaId: string, remote: LanguageChoice): void {
  const at = remote.languageUpdatedAt;
  if (!metaId || metaId === "__proto__" || !at || !Number.isFinite(at) || at > Date.now() + 300_000) return;
  const store = loadStore();
  const prev = store[metaId];
  if ((prev?.languageUpdatedAt ?? prev?.updatedAt ?? 0) >= at) return;
  const choice = languages(remote);
  if (!Object.keys(choice).length) return;
  store[metaId] = { ...prev, ...choice, updatedAt: Math.max(at, prev?.updatedAt ?? 0), languageUpdatedAt: at };
  persistStore();
}

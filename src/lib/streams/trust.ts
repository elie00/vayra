import type { ParsedStream, Resolution } from "./types";
export type { Resolution };

export type TrustOptions = {
  kind?: "movie" | "series";
  expectedTitle?: string | null;
  expectedYear?: number | null;
  expectedSeason?: number | null;
  expectedEpisode?: number | null;
  releaseDate?: string | null;
  allowSeasonPacks?: boolean;
  allowCam?: boolean;
  allowSizeOutliers?: boolean;
  strict?: boolean;
  disabled?: boolean;
  preferredLanguages?: string[];
  preferredAudioLangs?: string[];
  requirePreferredLanguage?: boolean;
  isAnime?: boolean;
};

export type Rejection = {
  stream: ParsedStream;
  reason: string;
};

const FILENAME_BLACKLIST = [".exe", ".zip", ".rar", ".lnk", ".scr", ".bat", ".iso", ".img"];
const TRAILER_RX = /(?<![A-Za-z0-9])(?:trailer|teaser|tlr|trl|tra(?:iler)?|sneak[\s.\-_]?peek|preview|behind[\s.\-_]?the[\s.\-_]?scenes|featurette|making[\s.\-_]?of|deleted[\s.\-_]?scene|bloopers?|gag[\s.\-_]?reel|extras?|promo)(?![A-Za-z0-9])/i;
const UNCACHED_EMOJI_RX = /[⬇⏳⌛⏬🔽📥☁]/u;
const PLACEHOLDER_BANNER_RX = /(?:🚫|⚠️?|❗|ℹ️?)\s*(?:no\s+streams?\s+(?:found|available)|streams?\s+filtered|streams?\s+blocked|filtered)/iu;
const STATUS_LINE_RX = /\b(?:expires?\s+in|days?\s+left|premium\s+(?:active|expir(?:ed|ing))|api\s+limit|quota\s+used)\b/i;
const TINY_STUB_FLOOR = 5 * 1024 ** 2;

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;

const MOVIE_MIN_SIZE: Record<Resolution, [number, number, number]> = {
  "4K": [Math.round(2.5 * GIB), Math.round(1.5 * GIB), 600 * MIB],
  "1080p": [Math.round(1.2 * GIB), 700 * MIB, 250 * MIB],
  "720p": [600 * MIB, 400 * MIB, 120 * MIB],
  "480p": [250 * MIB, 150 * MIB, 50 * MIB],
  SD: [200 * MIB, 100 * MIB, 25 * MIB],
};

const EPISODE_MIN_SIZE: Record<Resolution, [number, number, number]> = {
  "4K": [Math.round(1.0 * GIB), 600 * MIB, 200 * MIB],
  "1080p": [400 * MIB, 250 * MIB, 100 * MIB],
  "720p": [200 * MIB, 120 * MIB, 40 * MIB],
  "480p": [80 * MIB, 50 * MIB, 12 * MIB],
  SD: [50 * MIB, 30 * MIB, 8 * MIB],
};

const ANIME_EPISODE_MIN_SIZE: Record<Resolution, [number, number, number]> = {
  "4K": [600 * MIB, 400 * MIB, 150 * MIB],
  "1080p": [220 * MIB, 150 * MIB, 50 * MIB],
  "720p": [100 * MIB, 60 * MIB, 20 * MIB],
  "480p": [40 * MIB, 28 * MIB, 8 * MIB],
  SD: [25 * MIB, 18 * MIB, 5 * MIB],
};


const VIDEO_EXT_RE = /\.(mkv|mp4|m4v|avi|webm|mov|ts)(?:\?|$)/i;

type PreparedTrust = {
  strict: boolean;
  inCinemaWindow: boolean;
  olderCatalog: boolean;
  yearTolerance: number;
  expectedSeq: number | null;
  expectedTokens: string[];
  expectedSet: Set<string>;
};

export function applyTrust(
  streams: ParsedStream[],
  opts: TrustOptions = {},
): { keep: ParsedStream[]; rejected: Rejection[] } {
  if (opts.disabled) {
    return { keep: streams.slice(), rejected: [] };
  }
  const keep: ParsedStream[] = [];
  const rejected: Rejection[] = [];
  const nowMs = Date.now();
  const currentYear = new Date(nowMs).getFullYear();
  const releaseMs = opts.releaseDate ? Date.parse(opts.releaseDate) : Number.NaN;
  const releaseDays = Number.isNaN(releaseMs) ? Number.NaN : (nowMs - releaseMs) / 86_400_000;
  const inCinemaWindow = Number.isFinite(releaseDays) && releaseDays > -90 && releaseDays < 60;
  const olderCatalog = Number.isFinite(releaseDays)
    ? releaseDays > 365 * 2
    : opts.expectedYear != null && currentYear - opts.expectedYear > 2;
  const expectedTitle = opts.expectedTitle ?? null;
  const expectedTokens = expectedTitle ? tokenize(expectedTitle) : [];
  const prep: PreparedTrust = {
    strict: opts.strict ?? true,
    inCinemaWindow,
    olderCatalog,
    yearTolerance: yearToleranceFor(opts.expectedYear ?? null, currentYear),
    expectedSeq: expectedTitle ? sequelMarker(expectedTitle) : null,
    expectedTokens,
    expectedSet: new Set(expectedTokens),
  };
  for (let i = 0; i < streams.length; i++) {
    const s = streams[i];
    const reason = checkOne(s, opts, prep);
    if (reason) rejected.push({ stream: s, reason });
    else keep.push(s);
  }
  return { keep, rejected };
}

const SHORT_FORMAT_RX = /\b(short|shorts|mini|mini[\s.\-_]?episode|ova|special|specials|skit|sketch|chibi|micro|webisode|vignette|interlude)\b/i;

function isShortFormat(s: ParsedStream): boolean {
  const filenameRaw = s.behaviorHints?.filename ?? s.behaviorHints?.fileName ?? "";
  return (
    (filenameRaw !== "" && SHORT_FORMAT_RX.test(filenameRaw)) ||
    (s.title != null && SHORT_FORMAT_RX.test(s.title)) ||
    (s.name != null && SHORT_FORMAT_RX.test(s.name))
  );
}

function pickFloor(
  table: Record<Resolution, [number, number, number]>,
  resolution: Resolution,
  inCinemaWindow: boolean,
  olderCatalog: boolean,
): number {
  const [cinema, normal, older] = table[resolution] ?? table.SD;
  if (olderCatalog) return older;
  if (inCinemaWindow) return cinema;
  return normal;
}

function checkOne(
  s: ParsedStream,
  opts: TrustOptions,
  prep: PreparedTrust,
): string | null {
  const { strict, inCinemaWindow, olderCatalog } = prep;
  const hasPlayableUrl =
    !!s.url || !!s.infoHash || !!s.ytId || !!s.externalUrl || !!s.nzbUrl;
  if (!hasPlayableUrl) {
    return "no-playable-source";
  }
  const titleStr = s.title ?? "";
  const nameStr = s.name ?? "";
  const descStr = s.description ?? "";
  if (
    (titleStr && PLACEHOLDER_BANNER_RX.test(titleStr)) ||
    (nameStr && PLACEHOLDER_BANNER_RX.test(nameStr)) ||
    (descStr && PLACEHOLDER_BANNER_RX.test(descStr))
  ) {
    return "addon-placeholder-banner";
  }
  if (!s.infoHash && (!s.url || !VIDEO_EXT_RE.test(s.url))) {
    if (
      !s.behaviorHints?.videoSize &&
      !s.behaviorHints?.filename &&
      ((titleStr && STATUS_LINE_RX.test(titleStr)) ||
        (nameStr && STATUS_LINE_RX.test(nameStr)) ||
        (descStr && STATUS_LINE_RX.test(descStr)))
    ) {
      return "addon-status-card";
    }
  }

  const filenameRaw = s.behaviorHints?.filename ?? s.behaviorHints?.fileName ?? "";
  if (filenameRaw) {
    const filename = filenameRaw.toLowerCase();
    for (let i = 0; i < FILENAME_BLACKLIST.length; i++) {
      const ext = FILENAME_BLACKLIST[i];
      if (filename.endsWith(ext)) return `suspicious-extension:${ext}`;
    }
  }

  if (
    (filenameRaw && TRAILER_RX.test(filenameRaw)) ||
    (titleStr && TRAILER_RX.test(titleStr)) ||
    (nameStr && TRAILER_RX.test(nameStr))
  ) {
    return "trailer-or-extra";
  }

  if (
    (titleStr && UNCACHED_EMOJI_RX.test(titleStr)) ||
    (nameStr && UNCACHED_EMOJI_RX.test(nameStr)) ||
    (descStr && UNCACHED_EMOJI_RX.test(descStr))
  ) {
    return "addon-uncached-emoji";
  }

  if (s.size != null && s.size < TINY_STUB_FLOOR) {
    return "size-stub";
  }

  if (opts.kind === "movie" && s.size != null) {
    const floor = pickFloor(MOVIE_MIN_SIZE, s.resolution, inCinemaWindow, olderCatalog);
    if (s.size < floor) return `movie-stub-too-small-for-${s.resolution}`;
  }

  if (
    opts.kind === "movie" &&
    s.size != null &&
    inCinemaWindow &&
    s.source !== "CAM" &&
    s.source !== "TS" &&
    s.source !== "HDTS" &&
    s.source !== "TC"
  ) {
    const sizeMB = s.size / MIB;
    if (sizeMB < 250) return `new-release-virus-${Math.round(sizeMB)}mb`;
    if (sizeMB < 500 && !isShortFormat(s)) {
      return `new-release-stub-${Math.round(sizeMB)}mb`;
    }
  }

  if (opts.kind === "movie" && !opts.isAnime) {
    if (s.seasonPack || s.season != null || s.episode != null) {
      return "series-result-for-movie";
    }
  }

  if (
    strict &&
    opts.kind === "movie" &&
    !opts.isAnime &&
    inCinemaWindow &&
    opts.expectedYear != null &&
    s.year == null &&
    s.source === "Other" &&
    s.resolution === "SD"
  ) {
    return "cinema-bare-untagged";
  }

  if (strict && opts.kind === "movie" && opts.expectedTitle && s.parsedTitle) {
    if (!titleMatchesPrepared(prep, s.parsedTitle, s.year, opts.expectedYear ?? null)) {
      return "title-mismatch";
    }
  }

  if (
    strict &&
    opts.kind === "movie" &&
    inCinemaWindow &&
    opts.expectedYear != null &&
    s.year != null &&
    s.year !== opts.expectedYear
  ) {
    return `cinema-year-mismatch:${s.year}-vs-${opts.expectedYear}`;
  }

  if (strict && opts.kind === "movie" && prep.expectedSeq != null && prep.expectedSeq >= 2) {
    const haystack = filenameRaw ? `${filenameRaw} ${titleStr}` : titleStr;
    if (!haystackHasSequelToken(haystack, prep.expectedSeq)) {
      return "filename-missing-sequel";
    }
  }

  if (strict && opts.kind === "movie" && inCinemaWindow) {
    if (s.source === "BluRay" || s.remux) {
      return "fresh-cinema-fake-bluray";
    }
    if (s.resolution === "4K" && (s.source === "WEB-DL" || s.source === "WEBRip" || s.source === "BDRip" || s.source === "HDRip")) {
      return "fresh-cinema-fake-4k-web";
    }
    if (
      s.source === "HDTV" &&
      (s.resolution === "4K" || s.resolution === "1080p")
    ) {
      return "fresh-cinema-fake-hdtv";
    }
  }

  if (opts.kind === "series" && s.size != null && !isShortFormat(s)) {
    const table = opts.isAnime ? ANIME_EPISODE_MIN_SIZE : EPISODE_MIN_SIZE;
    const floor = pickFloor(table, s.resolution, inCinemaWindow, olderCatalog);
    if (s.size < floor) return `episode-stub-too-small-for-${s.resolution}`;
  }

  if (strict && opts.kind === "series" && !opts.isAnime && opts.expectedTitle && s.parsedTitle) {
    if (!titleMatchesPrepared(prep, s.parsedTitle, s.year, opts.expectedYear ?? null)) {
      return "title-mismatch";
    }
  }

  const hasFileIdx = s.fileIdx != null;

  if (
    strict &&
    !opts.isAnime &&
    !hasFileIdx &&
    opts.expectedSeason != null &&
    s.season != null &&
    s.season !== opts.expectedSeason &&
    !s.seasonPack
  ) {
    return `season-mismatch:${s.season}-vs-${opts.expectedSeason}`;
  }

  if (
    strict &&
    !opts.isAnime &&
    !hasFileIdx &&
    !s.seasonPack &&
    opts.expectedEpisode != null &&
    s.episode != null &&
    s.episode !== opts.expectedEpisode
  ) {
    return `episode-mismatch:${s.episode}-vs-${opts.expectedEpisode}`;
  }

  if (s.scamScore >= 5 && !opts.allowCam && !olderCatalog) {
    return `scam-score-${s.scamScore}`;
  }

  return null;
}

const ROMAN_TO_NUM: Record<string, number> = {
  ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10,
};

const TITLE_STOPWORDS = new Set([
  "the", "a", "an", "of", "and", "in", "to", "for", "on", "at", "by",
  "is", "or", "as", "from", "with", "into", "movie", "film",
]);

const NUM_TO_ROMAN: Record<number, string> = {
  2: "ii", 3: "iii", 4: "iv", 5: "v", 6: "vi", 7: "vii", 8: "viii", 9: "ix", 10: "x",
};
const NUM_TO_WORD: Record<number, string> = {
  2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight", 9: "nine", 10: "ten",
};
const SEQUEL_TOKEN_RX_CACHE = new Map<number, RegExp>();

function haystackHasSequelToken(haystack: string, expectedSeq: number): boolean {
  let re = SEQUEL_TOKEN_RX_CACHE.get(expectedSeq);
  if (!re) {
    const parts = [String(expectedSeq)];
    const roman = NUM_TO_ROMAN[expectedSeq];
    if (roman) parts.push(roman);
    const word = NUM_TO_WORD[expectedSeq];
    if (word) parts.push(word);
    re = new RegExp(`(?<![A-Za-z0-9])(?:${parts.join("|")})(?![A-Za-z0-9])`, "i");
    SEQUEL_TOKEN_RX_CACHE.set(expectedSeq, re);
  }
  return re.test(haystack);
}

const YEAR_PAREN_RE = /\(\d{4}\)/g;
const SEQUEL_WORD_RE = /\b(part|chapter|vol|volume)\b/gi;
const SEQUEL_END_RE = /(?:\s|^)(\d{1,2}|[ivx]+)\s*$/i;
const DIGITS_ONLY_RE = /^\d+$/;

function sequelMarker(title: string): number | null {
  const cleaned = title
    .replace(YEAR_PAREN_RE, "")
    .replace(SEQUEL_WORD_RE, "");
  const m = cleaned.trim().match(SEQUEL_END_RE);
  if (!m) return null;
  const tok = m[1].toLowerCase();
  if (DIGITS_ONLY_RE.test(tok)) {
    const n = parseInt(tok, 10);
    if (n >= 2 && n <= 20) return n;
    return null;
  }
  return ROMAN_TO_NUM[tok] ?? null;
}

const NON_ASCII_RE = /[^\x00-\x7f]/;
const COMBINING_MARKS_RE = /[\u0300-\u036f]/g;
const ALNUM_RUN_RE = /[a-z0-9]+/g;

function tokenize(text: string): string[] {
  const norm = NON_ASCII_RE.test(text)
    ? text.toLowerCase().normalize("NFKD").replace(COMBINING_MARKS_RE, "")
    : text.toLowerCase();
  const words = norm.match(ALNUM_RUN_RE);
  if (!words) return [];
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w.length >= 3 && !TITLE_STOPWORDS.has(w)) out.push(w);
  }
  return out;
}

function countOverlap(words: string[], lookup: Set<string>): number {
  let hits = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (lookup.has(w)) {
      hits++;
      continue;
    }
    if (w.length >= 4) {
      for (const l of lookup) {
        if (l.length >= 4 && (w.startsWith(l) || l.startsWith(w))) {
          hits++;
          break;
        }
      }
    }
  }
  return hits;
}

function titleMatchesPrepared(
  prep: PreparedTrust,
  parsed: string,
  parsedYear: number | null,
  expectedYear: number | null,
): boolean {
  const { expectedSeq, expectedTokens, expectedSet, yearTolerance } = prep;
  const parsedSeq = sequelMarker(parsed);
  if (expectedSeq != null && parsedSeq != null && parsedSeq !== expectedSeq) return false;
  if (expectedSeq != null && parsedSeq == null) {
    if (parsedYear == null || expectedYear == null) return false;
    if (Math.abs(parsedYear - expectedYear) > yearTolerance) return false;
  }
  if (expectedSeq == null && parsedSeq != null && parsedSeq >= 2) {
    if (parsedYear == null || expectedYear == null) return false;
    if (Math.abs(parsedYear - expectedYear) > yearTolerance) return false;
  }
  if (expectedTokens.length === 0) return true;
  const parsedTokens = tokenize(parsed);
  if (parsedTokens.length === 0) return true;
  const parsedSet = new Set(parsedTokens);
  const overlap = countOverlap(expectedTokens, parsedSet);
  const reverseOverlap = countOverlap(parsedTokens, expectedSet);
  const expectedRatio = overlap / expectedTokens.length;
  const parsedRatio = reverseOverlap / parsedTokens.length;
  if (expectedTokens.length <= 2 && parsedTokens.length - overlap > 2) {
    return false;
  }
  return expectedRatio >= 0.5 || parsedRatio >= 0.5 || overlap >= 2;
}

function yearToleranceFor(expectedYear: number | null, currentYear: number): number {
  if (expectedYear == null) return 1;
  const age = currentYear - expectedYear;
  if (age >= 30) return 4;
  if (age >= 15) return 3;
  if (age >= 5) return 2;
  return 1;
}

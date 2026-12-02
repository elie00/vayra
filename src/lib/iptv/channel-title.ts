const COUNTRY_PREFIXES = [
  "US", "USA", "UK", "GB", "CA", "AU", "NZ", "IE", "FR", "DE", "IT", "ES",
  "PT", "BR", "MX", "NL", "SE", "NO", "DK", "FI", "PL", "RU", "TR", "JP",
  "KR", "CN", "IN", "AR", "EN", "AM", "EU", "LATAM", "LATINO",
];

const QUALITY_TOKENS = ["HD", "FHD", "UHD", "4K", "SD", "HEVC", "265", "264", "1080", "720"];

const NOISE_WORDS = new Set([
  "TV", "NETWORK", "CHANNEL", "STREAM", "LIVE", "PPV", "VIP", "BACKUP",
  "PRIMARY", "MAIN", "ALT", "GOLD", "PLUS", "PREMIUM", "FREE",
]);

const SKIP_HYDRATION_TOKENS = [
  "NEWS", "SPORT", "SPORTS", "WEATHER", "RADIO", "MUSIC", "EVENT",
  "EVENTS", "MATCH", "GAME", "LIVE",
];

const SEASON_EP_RE = /\bS\d{1,3}E\d{1,3}\b/i;
const SEASON_ONLY_RE = /\bS\d{1,3}\b/i;
const RES_P_RE = /\b\d{2,4}p\b/gi;
const ALWAYS_ON_RE = /\b24\/7\b/gi;
const QUALITY_TOKENS_RE = new RegExp(`\\b(?:${QUALITY_TOKENS.join("|")})\\b`, "gi");
const COUNTRY_PREFIX_RE = new RegExp(`^(?:${COUNTRY_PREFIXES.join("|")})\\s*[:\\-|]\\s*`, "i");
const SYMBOLS_RE = /[#*_~`<>]+/g;
const MULTI_SPACE_RE = /\s+/g;

export type ExtractedTitle = {
  raw: string;
  query: string | null;
  preferType: "movie" | "series" | null;
};

export function extractTitleFromChannelName(name: string): ExtractedTitle {
  const raw = name.trim();
  let working = raw;
  const lastPipe = working.lastIndexOf("|");
  if (lastPipe > 0 && lastPipe < working.length - 1) {
    working = working.slice(lastPipe + 1).trim();
  }
  const lastDash = working.lastIndexOf(" - ");
  if (lastDash > 0 && lastDash < working.length - 3) {
    const after = working.slice(lastDash + 3).trim();
    if (after.length >= 3) working = after;
  }
  const isEpisodic = SEASON_EP_RE.test(working);
  working = working
    .replace(SEASON_EP_RE, "")
    .replace(SEASON_ONLY_RE, "")
    .replace(RES_P_RE, "")
    .replace(ALWAYS_ON_RE, "")
    .replace(QUALITY_TOKENS_RE, "")
    .trim();
  // Apply COUNTRY_PREFIX_RE repeatedly only if matched (preserves loop over COUNTRY_PREFIXES if chained, usually 0-1 times)
  while (COUNTRY_PREFIX_RE.test(working)) {
    working = working.replace(COUNTRY_PREFIX_RE, "").trim();
  }
  working = working.replace(SYMBOLS_RE, " ").replace(MULTI_SPACE_RE, " ").trim();
  if (!working) {
    return { raw, query: null, preferType: null };
  }
  const lower = working.toLowerCase();
  const words = lower.split(" ");
  let cleaned = "";
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w && !NOISE_WORDS.has(w.toUpperCase())) {
      cleaned = cleaned ? `${cleaned} ${w}` : w;
    }
  }
  if (!cleaned || cleaned.length < 3) {
    return { raw, query: null, preferType: null };
  }
  const upper = raw.toUpperCase();
  for (let i = 0; i < SKIP_HYDRATION_TOKENS.length; i++) {
    if (upper.includes(SKIP_HYDRATION_TOKENS[i])) {
      return { raw, query: null, preferType: null };
    }
  }
  return {
    raw,
    query: cleaned,
    preferType: isEpisodic ? "series" : null,
  };
}

const REGION_TO_TOKENS: Record<string, string[]> = {
  US: ["US", "USA", "UNITED STATES", "AMERICA", "AMERICAN"],
  CA: ["CA", "CAN", "CANADA", "CANADIAN"],
  GB: ["UK", "GB", "BRITAIN", "BRITISH", "ENGLAND", "ENGLISH"],
  AU: ["AU", "AUS", "AUSTRALIA", "AUSTRALIAN"],
  NZ: ["NZ", "NEW ZEALAND"],
  IE: ["IE", "IRELAND", "IRISH"],
  IN: ["IN", "INDIA", "INDIAN"],
  FR: ["FR", "FRANCE", "FRENCH"],
  DE: ["DE", "GERMANY", "DEUTSCH", "GERMAN"],
  IT: ["IT", "ITALY", "ITALIAN"],
  ES: ["ES", "SPAIN", "SPANISH"],
  PT: ["PT", "PORTUGAL", "PORTUGUESE"],
  BR: ["BR", "BRAZIL", "BRASIL"],
  MX: ["MX", "MEXICO", "MEXICAN"],
  NL: ["NL", "NETHERLANDS", "DUTCH"],
  SE: ["SE", "SWEDEN", "SWEDISH"],
  NO: ["NO", "NORWAY", "NORWEGIAN"],
  DK: ["DK", "DENMARK", "DANISH"],
  FI: ["FI", "FINLAND", "FINNISH"],
  PL: ["PL", "POLAND", "POLISH"],
  RU: ["RU", "RUSSIA", "RUSSIAN"],
  TR: ["TR", "TURKEY", "TURKISH"],
  JP: ["JP", "JAPAN", "JAPANESE"],
  KR: ["KR", "KOREA", "KOREAN"],
  CN: ["CN", "CHINA", "CHINESE"],
};

const LANG_TO_TOKENS: Record<string, string[]> = {
  english: ["EN", "ENG", "ENGLISH", "US", "UK", "CA", "AU"],
  spanish: ["ES", "ESP", "SPANISH", "ESPANOL", "LATINO"],
  french: ["FR", "FRA", "FRENCH", "FRANCAIS"],
  german: ["DE", "GER", "GERMAN", "DEUTSCH"],
  italian: ["IT", "ITA", "ITALIAN", "ITALIANO"],
  portuguese: ["PT", "POR", "PORTUGUESE", "BR", "BRAZIL"],
  dutch: ["NL", "DUTCH", "NEDERLANDS"],
  russian: ["RU", "RUS", "RUSSIAN"],
  arabic: ["AR", "ARA", "ARABIC", "ARAB"],
  turkish: ["TR", "TUR", "TURKISH"],
  hindi: ["HI", "HIN", "HINDI", "INDIAN"],
  japanese: ["JA", "JPN", "JAPANESE"],
  korean: ["KO", "KOR", "KOREAN"],
  chinese: ["ZH", "CHI", "CHINESE", "MANDARIN"],
  polish: ["PL", "POL", "POLISH"],
  swedish: ["SV", "SWE", "SWEDISH"],
  norwegian: ["NO", "NOR", "NORWEGIAN"],
  danish: ["DA", "DAN", "DANISH"],
  finnish: ["FI", "FIN", "FINNISH"],
};

const NEUTRAL_PRIORITY_BUMP = new Set([
  "ENTERTAINMENT",
  "NEWS",
  "SPORTS",
  "MOVIES",
  "KIDS",
  "DOCUMENTARY",
]);

const COLLATOR = new Intl.Collator();

function scoreGroupPrepared(
  group: string,
  regionTokens: string[],
  langEntries: string[][],
): number {
  const tokens = tokenize(group);
  if (tokens.length === 0) return 0;
  const head = tokens[0];
  for (let i = 0; i < regionTokens.length; i++) {
    if (regionTokens[i] === head) return 100;
  }
  for (let i = 0; i < regionTokens.length; i++) {
    if (tokens.includes(regionTokens[i])) return 80;
  }
  for (let i = 0; i < langEntries.length; i++) {
    const langTokens = langEntries[i];
    if (langTokens.length === 0) continue;
    for (let j = 0; j < langTokens.length; j++) {
      if (langTokens[j] === head) return 60 - i * 5;
    }
    for (let j = 0; j < langTokens.length; j++) {
      if (tokens.includes(langTokens[j])) return 45 - i * 5;
    }
  }
  if (NEUTRAL_PRIORITY_BUMP.has(head)) return 5;
  return 0;
}

function prepareRelevanceContext(region: string, preferredLanguages: string[]): {
  regionTokens: string[];
  langEntries: string[][];
} {
  const regionTokens = REGION_TO_TOKENS[region.toUpperCase()] ?? [];
  const langEntries: string[][] = new Array(preferredLanguages.length);
  for (let i = 0; i < preferredLanguages.length; i++) {
    langEntries[i] = LANG_TO_TOKENS[preferredLanguages[i].toLowerCase()] ?? [];
  }
  return { regionTokens, langEntries };
}

export function scoreGroupForUser(
  group: string,
  region: string,
  preferredLanguages: string[],
): number {
  const { regionTokens, langEntries } = prepareRelevanceContext(region, preferredLanguages);
  return scoreGroupPrepared(group, regionTokens, langEntries);
}

export function sortGroupsByRelevance(
  groups: string[],
  region: string,
  preferredLanguages: string[],
): string[] {
  const { regionTokens, langEntries } = prepareRelevanceContext(region, preferredLanguages);
  const scoreMap = new Map<string, number>();
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (!scoreMap.has(g)) {
      scoreMap.set(g, scoreGroupPrepared(g, regionTokens, langEntries));
    }
  }
  return [...groups].sort((a, b) => {
    const sa = scoreMap.get(a)!;
    const sb = scoreMap.get(b)!;
    if (sa !== sb) return sb - sa;
    return COLLATOR.compare(a, b);
  });
}

export function sortChannelsByGroupRelevance<
  T extends { group: string | null },
>(channels: T[], region: string, preferredLanguages: string[]): T[] {
  const { regionTokens, langEntries } = prepareRelevanceContext(region, preferredLanguages);
  const scoreCache = new Map<string, number>();
  const scoreOf = (group: string | null): number => {
    if (!group) return -1;
    let v = scoreCache.get(group);
    if (v === undefined) {
      v = scoreGroupPrepared(group, regionTokens, langEntries);
      scoreCache.set(group, v);
    }
    return v;
  };
  return [...channels].sort((a, b) => {
    const sa = scoreOf(a.group);
    const sb = scoreOf(b.group);
    if (sa !== sb) return sb - sa;
    const ga = a.group ?? "";
    const gb = b.group ?? "";
    if (ga !== gb) return COLLATOR.compare(ga, gb);
    return 0;
  });
}

const TOKEN_SPLIT_RE = /[\s|/_\-:]+/;
const NON_UPPER_RE = /[^A-Z]/g;

function tokenize(group: string): string[] {
  const parts = group.toUpperCase().split(TOKEN_SPLIT_RE);
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const cleaned = parts[i].replace(NON_UPPER_RE, "");
    if (cleaned) out.push(cleaned);
  }
  return out;
}

const LANG_TOKENS: Record<string, string> = {
  ENG: "English",
  ENGLISH: "English",
  ITA: "Italian",
  ITALIAN: "Italian",
  RUS: "Russian",
  RUSSIAN: "Russian",
  HIN: "Hindi",
  HINDI: "Hindi",
  ESP: "Spanish",
  SPA: "Spanish",
  SPANISH: "Spanish",
  LAT: "Spanish (Latin America)",
  LATINO: "Spanish (Latin America)",
  LATAM: "Spanish (Latin America)",
  CASTELLANO: "Spanish",
  KOR: "Korean",
  KOREAN: "Korean",
  JPN: "Japanese",
  JAPANESE: "Japanese",
  JAP: "Japanese",
  CHN: "Chinese",
  CHI: "Chinese",
  CHINESE: "Chinese",
  ZHO: "Chinese",
  MAN: "Chinese",
  MANDARIN: "Chinese",
  CANTONESE: "Chinese",
  POR: "Portuguese",
  PORTUGUESE: "Portuguese",
  PTBR: "Portuguese",
  DUBLADO: "Portuguese",
  GER: "German",
  GERMAN: "German",
  DEU: "German",
  FRA: "French",
  FRENCH: "French",
  FRE: "French",
  TRUEFRENCH: "French",
  VFF: "French",
  VFQ: "French",
  VF2: "French",
  VFI: "French",
  VF: "French",
  VOSTFR: "French",
  TUR: "Turkish",
  TURKISH: "Turkish",
  ARA: "Arabic",
  ARABIC: "Arabic",
  TAM: "Tamil",
  TAMIL: "Tamil",
  TEL: "Telugu",
  TELUGU: "Telugu",
  CES: "Czech",
  CZECH: "Czech",
  CZE: "Czech",
  DAN: "Danish",
  DANISH: "Danish",
  FIN: "Finnish",
  FINNISH: "Finnish",
  HEB: "Hebrew",
  HEBREW: "Hebrew",
  HUN: "Hungarian",
  HUNGARIAN: "Hungarian",
  NLD: "Dutch",
  DUTCH: "Dutch",
  DUT: "Dutch",
  NOR: "Norwegian",
  NORWEGIAN: "Norwegian",
  POL: "Polish",
  POLISH: "Polish",
  RON: "Romanian",
  ROMANIAN: "Romanian",
  ROM: "Romanian",
  SWE: "Swedish",
  SWEDISH: "Swedish",
  THA: "Thai",
  THAI: "Thai",
  UKR: "Ukrainian",
  UKRAINIAN: "Ukrainian",
  VIE: "Vietnamese",
  VIETNAMESE: "Vietnamese",
};

const LANG_RX =
  /\b(ENG(?:LISH)?|ITA(?:LIAN)?|RUS(?:SIAN)?|HIN(?:DI)?|ESP|SPA(?:NISH)?|LAT(?:INO|AM)?|CASTELLANO|KOR(?:EAN)?|JPN|JAPANESE|JAP|CHN|CHI(?:NESE)?|ZHO|MAN(?:DARIN)?|CANTONESE|POR(?:TUGUESE)?|PTBR|DUBLADO|GER(?:MAN)?|DEU|FRA|FRENCH|FRE|TRUEFRENCH|VFF|VFQ|VF2|VFI|VF|VOSTFR|TUR(?:KISH)?|ARA(?:BIC)?|TAM(?:IL)?|TEL(?:UGU)?|CES|CZECH|CZE|DAN(?:ISH)?|FIN(?:NISH)?|HEB(?:REW)?|HUN(?:GARIAN)?|NLD|DUTCH|DUT|NOR(?:WEGIAN)?|POL(?:ISH)?|RON|ROM|ROMANIAN|SWE(?:DISH)?|THA|THAI|UKR(?:AINIAN)?|VIE(?:TNAMESE)?|MULTI|DUAL)\b/gi;

const FLAG_TO_LANGUAGE: Record<string, string> = {
  US: "English", GB: "English", CA: "English", AU: "English", NZ: "English", IE: "English",
  ES: "Spanish", MX: "Spanish", AR: "Spanish", CO: "Spanish", PE: "Spanish", CL: "Spanish",
  IT: "Italian",
  DE: "German", AT: "German", CH: "German",
  FR: "French", BE: "French", LU: "French",
  JP: "Japanese",
  KR: "Korean", KP: "Korean",
  CN: "Chinese", HK: "Chinese", TW: "Chinese", SG: "Chinese",
  PT: "Portuguese", BR: "Portuguese",
  RU: "Russian", BY: "Russian",
  IN: "Hindi", PK: "Hindi",
  SA: "Arabic", AE: "Arabic", EG: "Arabic", IQ: "Arabic", JO: "Arabic", KW: "Arabic", LB: "Arabic", MA: "Arabic", QA: "Arabic", SY: "Arabic", TN: "Arabic",
  IL: "Hebrew",
  TR: "Turkish",
  NL: "Dutch",
  NO: "Norwegian",
  PL: "Polish",
  RO: "Romanian", MD: "Romanian",
  SE: "Swedish",
  DK: "Danish",
  FI: "Finnish",
  CZ: "Czech",
  HU: "Hungarian",
  TH: "Thai",
  UA: "Ukrainian",
  VN: "Vietnamese",
  GR: "Greek",
  ID: "Indonesian",
  MY: "Malay",
  PH: "Tagalog",
  IR: "Persian",
};

const FLAG_RX = /[\u{1F1E6}-\u{1F1FF}][\u{1F1E6}-\u{1F1FF}]/gu;
const ISO_PAIR_RX = /(?:^|[\.\-_\s\[(])(EN|FR|ES|IT|DE|PT|RU|JA|JP|KO|KR|ZH|CN|HI|AR|TR|NL|PL|RO|SV|SE|DA|FI|CS|CZ|HU|TH|UK|UA|VI|GB|US|MX|BR|CA|AU|NZ|TW|HK|IL|HE|SA|AE|EG|GR|ID|MY|PH|IR|FA)(?:[\.\-_\s\])]|$)/g;
const ISO_PAIR_TO_LANGUAGE: Record<string, string> = {
  EN: "English", GB: "English", US: "English", CA: "English", AU: "English", NZ: "English",
  ES: "Spanish", MX: "Spanish",
  IT: "Italian",
  DE: "German",
  FR: "French",
  PT: "Portuguese", BR: "Portuguese",
  RU: "Russian",
  JA: "Japanese", JP: "Japanese",
  KO: "Korean", KR: "Korean",
  ZH: "Chinese", CN: "Chinese", TW: "Chinese", HK: "Chinese",
  HI: "Hindi",
  AR: "Arabic", SA: "Arabic", AE: "Arabic", EG: "Arabic",
  TR: "Turkish",
  NL: "Dutch",
  PL: "Polish",
  RO: "Romanian",
  SV: "Swedish", SE: "Swedish",
  DA: "Danish",
  FI: "Finnish",
  CS: "Czech", CZ: "Czech",
  HU: "Hungarian",
  TH: "Thai",
  UK: "Ukrainian", UA: "Ukrainian",
  VI: "Vietnamese",
  IL: "Hebrew", HE: "Hebrew",
  GR: "Greek",
  ID: "Indonesian",
  MY: "Malay",
  PH: "Tagalog",
  IR: "Persian", FA: "Persian",
};

const HAS_RI_SURROGATE_RE = /[\uD83C]/;

export function parseLanguages(text: string): string[] {
  const concrete: string[] = [];
  const seen = new Set<string>();
  let hasMulti = false;

  LANG_RX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = LANG_RX.exec(text)) != null) {
    const upper = m[0].toUpperCase();
    const mapped = LANG_TOKENS[upper];
    if (mapped) {
      if (!seen.has(mapped)) {
        seen.add(mapped);
        concrete.push(mapped);
      }
    } else if (upper === "MULTI" || upper === "DUAL") {
      hasMulti = true;
    }
  }

  if (HAS_RI_SURROGATE_RE.test(text)) {
    FLAG_RX.lastIndex = 0;
    while ((m = FLAG_RX.exec(text)) != null) {
      const flag = m[0];
      const a = flag.codePointAt(0);
      const b = flag.codePointAt(2);
      if (a == null || b == null) continue;
      const code = String.fromCharCode(a - 0x1f1e6 + 65) + String.fromCharCode(b - 0x1f1e6 + 65);
      const lang = FLAG_TO_LANGUAGE[code];
      if (lang && !seen.has(lang)) {
        seen.add(lang);
        concrete.push(lang);
      }
    }
  }

  ISO_PAIR_RX.lastIndex = 0;
  while ((m = ISO_PAIR_RX.exec(text)) != null) {
    const lang = ISO_PAIR_TO_LANGUAGE[m[1].toUpperCase()];
    if (lang && !seen.has(lang)) {
      seen.add(lang);
      concrete.push(lang);
    }
  }

  if (concrete.length > 1) return ["Multi", ...concrete];
  if (concrete.length === 1) return concrete;
  return hasMulti ? ["Multi"] : [];
}

const SUB_TAG_RX = /\b(VOSTFR|SUBFRENCH|STFR|FRSUB|ENGSUB|SUBENG|MULTISUB)\b/gi;
const DUB_FRENCH_RX = /\b(TRUEFRENCH|VFF|VFQ|VF2|VFI|VF|FRENCH|FRA|FRE|MULTI|DUAL)\b/i;

function mapSubtitleLangCode(code?: string): string | null {
  if (!code) return null;
  const base = code.trim().split(/[-_]/)[0].toUpperCase();
  if (!base) return null;
  return LANG_TOKENS[base] ?? ISO_PAIR_TO_LANGUAGE[base] ?? null;
}

export function parseSubtitleLanguages(
  text: string,
  streamSubtitles?: Array<{ lang?: string }>,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (lang: string | null) => {
    if (!lang || seen.has(lang)) return;
    seen.add(lang);
    out.push(lang);
  };

  SUB_TAG_RX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SUB_TAG_RX.exec(text)) != null) {
    const token = m[0].toUpperCase();
    if (token === "VOSTFR" || token === "SUBFRENCH" || token === "STFR" || token === "FRSUB") {
      add("French");
    } else if (token === "ENGSUB" || token === "SUBENG") {
      add("English");
    } else if (token === "MULTISUB") {
      add("Multi");
    }
  }

  for (const sub of streamSubtitles ?? []) {
    add(mapSubtitleLangCode(sub.lang));
  }

  return out;
}

export function parseAudioTag(text: string): string | null {
  if (/\bTRUEFRENCH\b/i.test(text)) return "TrueFrench";
  if (/\bVFF\b/i.test(text)) return "VFF";
  if (/\bVFQ\b/i.test(text)) return "VFQ";
  if (/\bVF2\b/i.test(text)) return "VF2";
  if (/\bVFI\b/i.test(text)) return "VFI";
  if (/\b(VOSTFR|SUBFRENCH|STFR|FRSUB)\b/i.test(text) && !DUB_FRENCH_RX.test(text)) return "VOSTFR";
  if (/\bMULTI\b/i.test(text)) return "MULTI";
  if (/\bDUAL\b/i.test(text)) return "DUAL";
  if (/\b(FRENCH|VF)\b/i.test(text)) return "VF";
  return null;
}

export function isSubOnlyFrench(text: string): boolean {
  return /\b(VOSTFR|SUBFRENCH|STFR|FRSUB)\b/i.test(text) && !DUB_FRENCH_RX.test(text);
}

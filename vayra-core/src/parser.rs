use crate::types::*;
use once_cell::sync::Lazy;
use regex::{Regex, RegexSet};
use std::borrow::Cow;
use std::collections::{BTreeMap, HashSet};

#[inline]
fn contains_ascii_ci(haystack: &[u8], needle_lower: &[u8]) -> bool {
    let n = needle_lower.len();
    if n == 0 {
        return true;
    }
    if haystack.len() < n {
        return false;
    }
    let first = needle_lower[0];
    let first_upper = first.to_ascii_uppercase();
    let limit = haystack.len() - n;
    let mut i = 0;
    while i <= limit {
        let b = haystack[i];
        if b == first || b == first_upper {
            let mut j = 1;
            while j < n && haystack[i + j].to_ascii_lowercase() == needle_lower[j] {
                j += 1;
            }
            if j == n {
                return true;
            }
        }
        i += 1;
    }
    false
}

#[inline]
fn contains_bytes(haystack: &[u8], needle: &[u8]) -> bool {
    let n = needle.len();
    if n == 0 {
        return true;
    }
    if haystack.len() < n {
        return false;
    }
    let first = needle[0];
    let limit = haystack.len() - n;
    let mut i = 0;
    while i <= limit {
        if haystack[i] == first && &haystack[i..i + n] == needle {
            return true;
        }
        i += 1;
    }
    false
}

#[inline]
fn has_year_prefix(b: &[u8]) -> bool {
    if b.len() < 4 {
        return false;
    }
    let limit = b.len() - 3;
    let mut i = 0;
    while i < limit {
        if ((b[i] == b'1' && b[i + 1] == b'9') || (b[i] == b'2' && b[i + 1] == b'0'))
            && b[i + 2].is_ascii_digit()
            && b[i + 3].is_ascii_digit()
        {
            return true;
        }
        i += 1;
    }
    false
}

static TRUSTED_GROUPS: Lazy<HashSet<&'static str>> = Lazy::new(|| {
    let mut s = HashSet::new();
    for g in [
        "FRDS", "FRAMESTOR", "FORM", "EVO", "RARBG", "ETHEL", "FLUX", "QXR", "MEGUSTA",
        "ION10", "PSA", "AMIABLE", "GALAXYRG", "WEBDV", "RZEROX", "SIC", "TGX", "NTB",
        "NTG", "TEPES", "GECKOS", "SUCCESSFULCRAB", "SUBSPLEASE", "ERAI", "ERAIRAWS",
        "JUDAS", "ASW", "EMBER", "ANE", "CLEO", "BEATRICERAWS", "AKIHITO", "VODES",
        "NANDESUKA", "SMOL", "TENRAISENSEI", "GST", "ANIMEKAIZOKU", "REINFORCE", "RAWS",
        "OZR", "PURGATORY", "SHK", "KOTUWA", "KIRION", "COMMIE", "DAMEDESUYO", "MTBB",
        "GJM", "SOFCJ",
    ] {
        s.insert(g);
    }
    s
});

static LANG_TOKENS: Lazy<BTreeMap<&'static str, &'static str>> = Lazy::new(|| {
    let pairs: &[(&str, &str)] = &[
        ("ENG", "English"), ("ENGLISH", "English"),
        ("ITA", "Italian"), ("ITALIAN", "Italian"),
        ("RUS", "Russian"), ("RUSSIAN", "Russian"),
        ("HIN", "Hindi"), ("HINDI", "Hindi"),
        ("ESP", "Spanish"), ("SPA", "Spanish"), ("SPANISH", "Spanish"),
        ("LAT", "Spanish"), ("LATINO", "Spanish"), ("CASTELLANO", "Spanish"),
        ("KOR", "Korean"), ("KOREAN", "Korean"),
        ("JPN", "Japanese"), ("JAPANESE", "Japanese"), ("JAP", "Japanese"),
        ("CHN", "Chinese"), ("CHI", "Chinese"), ("CHINESE", "Chinese"),
        ("ZHO", "Chinese"), ("MAN", "Chinese"), ("MANDARIN", "Chinese"),
        ("CANTONESE", "Chinese"),
        ("POR", "Portuguese"), ("PORTUGUESE", "Portuguese"),
        ("PTBR", "Portuguese"), ("DUBLADO", "Portuguese"),
        ("GER", "German"), ("GERMAN", "German"), ("DEU", "German"),
        ("FRA", "French"), ("FRENCH", "French"), ("FRE", "French"),
        ("VFF", "French"), ("VFQ", "French"), ("VOSTFR", "French"),
        ("TUR", "Turkish"), ("TURKISH", "Turkish"),
        ("ARA", "Arabic"), ("ARABIC", "Arabic"),
        ("TAM", "Tamil"), ("TAMIL", "Tamil"),
        ("TEL", "Telugu"), ("TELUGU", "Telugu"),
        ("CES", "Czech"), ("CZECH", "Czech"), ("CZE", "Czech"),
        ("DAN", "Danish"), ("DANISH", "Danish"),
        ("FIN", "Finnish"), ("FINNISH", "Finnish"),
        ("HEB", "Hebrew"), ("HEBREW", "Hebrew"),
        ("HUN", "Hungarian"), ("HUNGARIAN", "Hungarian"),
        ("NLD", "Dutch"), ("DUTCH", "Dutch"), ("DUT", "Dutch"),
        ("NOR", "Norwegian"), ("NORWEGIAN", "Norwegian"),
        ("POL", "Polish"), ("POLISH", "Polish"),
        ("RON", "Romanian"), ("ROMANIAN", "Romanian"), ("ROM", "Romanian"),
        ("SWE", "Swedish"), ("SWEDISH", "Swedish"),
        ("THA", "Thai"), ("THAI", "Thai"),
        ("UKR", "Ukrainian"), ("UKRAINIAN", "Ukrainian"),
        ("VIE", "Vietnamese"), ("VIETNAMESE", "Vietnamese"),
    ];
    pairs.iter().copied().collect()
});

static FLAG_TO_LANGUAGE: Lazy<BTreeMap<&'static str, &'static str>> = Lazy::new(|| {
    let pairs: &[(&str, &str)] = &[
        ("US", "English"), ("GB", "English"), ("CA", "English"), ("AU", "English"),
        ("NZ", "English"), ("IE", "English"),
        ("ES", "Spanish"), ("MX", "Spanish"), ("AR", "Spanish"), ("CO", "Spanish"),
        ("PE", "Spanish"), ("CL", "Spanish"),
        ("IT", "Italian"),
        ("DE", "German"), ("AT", "German"), ("CH", "German"),
        ("FR", "French"), ("BE", "French"), ("LU", "French"),
        ("JP", "Japanese"),
        ("KR", "Korean"), ("KP", "Korean"),
        ("CN", "Chinese"), ("HK", "Chinese"), ("TW", "Chinese"), ("SG", "Chinese"),
        ("PT", "Portuguese"), ("BR", "Portuguese"),
        ("RU", "Russian"), ("BY", "Russian"),
        ("IN", "Hindi"), ("PK", "Hindi"),
        ("SA", "Arabic"), ("AE", "Arabic"), ("EG", "Arabic"), ("IQ", "Arabic"),
        ("JO", "Arabic"), ("KW", "Arabic"), ("LB", "Arabic"), ("MA", "Arabic"),
        ("QA", "Arabic"), ("SY", "Arabic"), ("TN", "Arabic"),
        ("IL", "Hebrew"),
        ("TR", "Turkish"),
        ("NL", "Dutch"),
        ("NO", "Norwegian"),
        ("PL", "Polish"),
        ("RO", "Romanian"), ("MD", "Romanian"),
        ("SE", "Swedish"),
        ("DK", "Danish"),
        ("FI", "Finnish"),
        ("CZ", "Czech"),
        ("HU", "Hungarian"),
        ("TH", "Thai"),
        ("UA", "Ukrainian"),
        ("VN", "Vietnamese"),
        ("GR", "Greek"),
        ("ID", "Indonesian"),
        ("MY", "Malay"),
        ("PH", "Tagalog"),
        ("IR", "Persian"),
    ];
    pairs.iter().copied().collect()
});

static ISO_PAIR_TO_LANGUAGE: Lazy<BTreeMap<&'static str, &'static str>> = Lazy::new(|| {
    let pairs: &[(&str, &str)] = &[
        ("EN", "English"), ("GB", "English"), ("US", "English"), ("CA", "English"),
        ("AU", "English"), ("NZ", "English"),
        ("ES", "Spanish"), ("MX", "Spanish"),
        ("IT", "Italian"),
        ("DE", "German"),
        ("FR", "French"),
        ("PT", "Portuguese"), ("BR", "Portuguese"),
        ("RU", "Russian"),
        ("JA", "Japanese"), ("JP", "Japanese"),
        ("KO", "Korean"), ("KR", "Korean"),
        ("ZH", "Chinese"), ("CN", "Chinese"), ("TW", "Chinese"), ("HK", "Chinese"),
        ("HI", "Hindi"),
        ("AR", "Arabic"), ("SA", "Arabic"), ("AE", "Arabic"), ("EG", "Arabic"),
        ("TR", "Turkish"),
        ("NL", "Dutch"),
        ("PL", "Polish"),
        ("RO", "Romanian"),
        ("SV", "Swedish"), ("SE", "Swedish"),
        ("DA", "Danish"),
        ("FI", "Finnish"),
        ("CS", "Czech"), ("CZ", "Czech"),
        ("HU", "Hungarian"),
        ("TH", "Thai"),
        ("UK", "Ukrainian"), ("UA", "Ukrainian"),
        ("VI", "Vietnamese"),
        ("IL", "Hebrew"), ("HE", "Hebrew"),
        ("GR", "Greek"),
        ("ID", "Indonesian"),
        ("MY", "Malay"),
        ("PH", "Tagalog"),
        ("IR", "Persian"), ("FA", "Persian"),
    ];
    pairs.iter().copied().collect()
});

static CONTAINER_RX: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i-u)\.(mkv|mp4|m4v|avi|webm|mov|ts|wmv)\b").unwrap());

static SIZE_RX: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i-u)(\d+(?:\.\d+)?)\s*(GB|MB|TB|GiB|MiB|TiB)\b").unwrap());

static SEEDERS_RX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:\x{1F465}|\x{1F464}|S:|seeds?:?|\bS\s*=\s*)\s*(\d+)").unwrap()
});

static ANIME_HASH_RX: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i-u)\[([0-9A-F]{8})\]").unwrap());

static HDR_SET: Lazy<RegexSet> = Lazy::new(|| {
    RegexSet::new([
        r"(?i-u)\bDV[+\-\s.]?HDR10\+?\b|\bDoVi[+\-\s.]?HDR10\+?\b|\bDolby[\.\s]?Vision[+\-\s.]?HDR10\+?\b",
        r"(?i-u)\bDV\b|\bDoVi\b|\bDolby[\.\s]?Vision\b",
        r"(?i-u)\bHDR10\+\b",
        r"(?i-u)\bHLG\b",
        r"(?i-u)\bHDR10?\b|\bHDR\b",
    ])
    .unwrap()
});
const HDR_LABELS: [HdrFormat; 5] = [
    HdrFormat::DvHdr10,
    HdrFormat::Dv,
    HdrFormat::Hdr10Plus,
    HdrFormat::Hlg,
    HdrFormat::Hdr10,
];

static SOURCE_SET: Lazy<RegexSet> = Lazy::new(|| {
    RegexSet::new([
        r"(?i-u)\bHC[\s._\-]?(?:HDRip|HD[\s._\-]?Rip|CAM(?:Rip)?)\b",
        r"(?i-u)\b(?:HD|Clean|New|HQ|TS)[\s._\-]?CAM(?:Rip)?\b|\bCAM(?:Rip)?\b",
        r"(?i-u)\bHD[\s._\-]?TS\b|\bHDTS\b",
        r"(?i-u)\bTELESYNC\b|\bTS[\s._\-]?Rip\b|\bPDVDRip\b",
        r"(?i-u)\bTELECINE\b|\bHD[\s._\-]?TC\b",
        r"(?i-u)\bSCREENER\b|\bDVDSCR\b|\bDVDScreener\b|\bBDSCR\b|\bWEB[\s._\-]?SCR\b|\bSCR\b",
        r"(?i-u)\bRemux\b",
        r"(?i-u)\bBluRay\b|\bBDRip\b|\bBRRip\b",
        r"(?i-u)\bWEB[\.\-]?DL\b",
        r"(?i-u)\bWEBRip\b|\bWEB-Rip\b",
        r"(?i-u)\bHDRip\b",
        r"(?i-u)\bDVDRip\b",
        r"(?i-u)\bHDTV\b",
    ])
    .unwrap()
});
const SOURCE_LABELS: [Source; 13] = [
    Source::CAM,
    Source::CAM,
    Source::HDTS,
    Source::TS,
    Source::TC,
    Source::SCR,
    Source::REMUX,
    Source::BluRay,
    Source::WebDl,
    Source::WEBRip,
    Source::HDRip,
    Source::DVDRip,
    Source::HDTV,
];

static AUDIO_CODEC_SET: Lazy<RegexSet> = Lazy::new(|| {
    RegexSet::new([
        r"(?i-u)\bAtmos\b",
        r"(?i-u)\bTrueHD\b",
        r"(?i-u)\bDTS-HD\.?MA\b|\bDTS\.?HD\.?MA\b",
        r"(?i-u)\bDTS\b",
        r"(?i-u)\bDDP?5?\.?1\+?\b|\bE-?AC3\b|\bDD\+\b",
        r"(?i-u)\bAC3\b",
        r"(?i-u)\bAAC\b",
        r"(?i-u)\bFLAC\b",
        r"(?i-u)\bOpus\b",
    ])
    .unwrap()
});
const AUDIO_CODEC_LABELS: [AudioCodec; 9] = [
    AudioCodec::Atmos,
    AudioCodec::TrueHd,
    AudioCodec::DtsHdMa,
    AudioCodec::Dts,
    AudioCodec::DdPlus,
    AudioCodec::Ac3,
    AudioCodec::Aac,
    AudioCodec::Flac,
    AudioCodec::Opus,
];

static CHANNELS_RX: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?-u)\b(7\.1|5\.1|6\.1|2\.1|2\.0)\b").unwrap());
static BIT_DEPTH_RX: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i-u)\b(8|10|12)\s*bit\b").unwrap());
static REPACK_RX: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i-u)\bREPACK(\d+)?\b").unwrap());
static REMUX_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i-u)\bRemux\b").unwrap());
static HARDCODED_RX: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i-u)\b(HC|HARDCODED|HARDSUB)\b").unwrap());
static YEAR_RANGE_RX: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?-u)\b(19\d\d|20\d\d)[\-\.](19\d\d|20\d\d)\b").unwrap());
static DISC_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i-u)\bDISC\s*(\d+)\b").unwrap());
static EDITION_RX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(
        r"(?i-u)\b(IMAX|EXTENDED|DIRECTORS?[.\s]?CUT|THEATRICAL|UNRATED|UNCUT|REMASTERED|RESTORATION|CRITERION|OPEN[.\s]?MATTE|HYBRID)\b",
    ).unwrap()
});

static QUALITY_STOP_RX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(
        r"(?i-u)\.(?:480p|576p|720p|1080p|1440p|2160p|4k|uhd|hdr|hdr10|dv|dovi|bluray|bdrip|brrip|web[\.\-]?dl|webrip|hdrip|hdtv|remux|cam|ts|hdts|tc|scr|x264|x265|hevc|avc|h\.?264|h\.?265|av1|aac|ac3|ddp?|eac3|dts|truehd|atmos|flac|opus|10bit|8bit|repack|proper|extended|directors?|imax|hybrid|hdr10\+|repack\d?|multi|dual|dubbed|sub|subbed|complete|amzn|nf|hulu|max|atvp|dsnp)",
    ).unwrap()
});

static FN_LABEL_PREFIX_RX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i-u)^(?:size|seeders?|peers?|languages?)\s*[:=]").unwrap()
});
static FN_LIBRARY_LABEL_RX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)^\[(?:RD|TB|AD|PM|DL)\+\]\s+\S+\s+library").unwrap()
});
static FN_TECH_SET: Lazy<RegexSet> = Lazy::new(|| {
    RegexSet::new([
        r"(?-u)\b(?:19|20)\d{2}\b",                                // 0: year
        r"(?i-u)\b\d{3,4}p\b",                                    // 1: res num
        r"(?i-u)\b(?:4k|uhd|2160p)\b",                            // 2: res 4k
        r"(?i-u)\bS\d{1,2}E\d{1,3}\b",                            // 3: episode
        r"(?i-u)\b(?:Blu[\.\-]?Ray|WEB[\.\-]?DL|WEBRip|HDRip|BDRip|HDTV|REMUX|Remux|HDCAM|TELESYNC|TELECINE|CAM|HDTS|DVDRip)\b", // 4: source
        r"(?i-u)\b(?:x264|x265|HEVC|AVC|h264|h265|AV1|MPEG2|MPEG-2)\b", // 5: codec
        r"(?i-u)\.(?:mkv|mp4|m4v|avi|ts)\b",                      // 6: container
    ])
    .unwrap()
});

static SEASON_PACK_RX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i-u)\b(complete|season[\s\.]?pack|s\d{1,2})\b").unwrap()
});

static EPTITLE_BAD_RX: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i-u)^(?:e\d+|episode|hdtv|webrip)$").unwrap());

static COMET_BINGE_RX: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i-u)^comet\|([a-z\-]+)\|").unwrap());

static MF_TRB_RX: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i-u)\bTRB\b|\bTorBox\b").unwrap());
static MF_TB_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i-u)\bTB\b").unwrap());
static MF_RD_FULL_RX: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i-u)\bReal[\s\-]?Debrid\b").unwrap());
static MF_RD_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i-u)\bRD\b").unwrap());
static MF_AD_FULL_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i-u)\bAllDebrid\b").unwrap());
static MF_AD_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i-u)\bAD\b").unwrap());
static MF_PM_FULL_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i-u)\bPremiumize\b").unwrap());
static MF_PM_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i-u)\bPM\b").unwrap());
static MF_DL_FULL_RX: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i-u)\bDebrid[\s\-]?Link\b").unwrap());
static MF_DL_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i-u)\bDL\b").unwrap());

#[derive(Debug, Default, Clone)]
struct PttResult {
    title: String,
    year: Option<u16>,
    resolution: Option<String>,
    codec: Option<String>,
    season: Option<i32>,
    episode: Option<i32>,
    group: Option<String>,
    channels: Option<f64>,
    bitdepth: Option<u8>,
    repack: bool,
    proper: bool,
    hardcoded: bool,
    extended: bool,
    unrated: bool,
    theatrical: bool,
    uncut: bool,
    remastered: bool,
    criterion: bool,
    openmatte: bool,
}

fn ptt_parse(title: &str) -> PttResult {
    let mut r = PttResult::default();
    let mut end_of_title = title.len();
    let b = title.as_bytes();

    macro_rules! note_idx {
        ($idx:expr) => {
            if let Some(i) = $idx {
                if i > 0 && i < end_of_title {
                    end_of_title = i;
                }
            }
        };
    }

    static PTT_YEAR_RX: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r"[^a-zA-Z0-9][\(\[]?((?:19[0-9]|20[012])[0-9])[\)\]]?").unwrap()
    });
    if has_year_prefix(b) {
        if let Some(c) = PTT_YEAR_RX.captures(title) {
            if let Some(m) = c.get(1) {
                if let Ok(y) = m.as_str().parse::<u16>() {
                    r.year = Some(y);
                }
                note_idx!(c.get(0).map(|m| m.start()));
            }
        }
    }

    static PTT_RES_NUM_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)([0-9]{3,4}[pi])").unwrap());
    static PTT_RES_4K_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i-u)\b(4k)").unwrap());
    static PTT_RES_1080_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)FHD|\b1080\b").unwrap());
    static PTT_RES_UHD_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i-u)UHD").unwrap());
    if b.windows(2)
        .any(|w| w[0].is_ascii_digit() && matches!(w[1], b'p' | b'P' | b'i' | b'I'))
    {
        if let Some(c) = PTT_RES_NUM_RX.captures(title) {
            r.resolution = Some(c.get(1).unwrap().as_str().to_ascii_lowercase());
            note_idx!(c.get(0).map(|m| m.start()));
        }
    }
    if r.resolution.is_none() && contains_ascii_ci(b, b"4k") {
        if let Some(c) = PTT_RES_4K_RX.captures(title) {
            r.resolution = Some(c.get(1).unwrap().as_str().to_ascii_lowercase());
            note_idx!(c.get(0).map(|m| m.start()));
        }
    }
    if r.resolution.is_none() && (contains_ascii_ci(b, b"fhd") || contains_bytes(b, b"1080")) {
        if let Some(m) = PTT_RES_1080_RX.find(title) {
            r.resolution = Some("1080p".to_string());
            note_idx!(Some(m.start()));
        }
    }
    if r.resolution.is_none() && contains_ascii_ci(b, b"uhd") {
        if let Some(m) = PTT_RES_UHD_RX.find(title) {
            r.resolution = Some("4k".to_string());
            note_idx!(Some(m.start()));
        }
    }

    static PTT_EXTENDED_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)EXTENDED(?:[\s.]CUT)?").unwrap());
    if contains_ascii_ci(b, b"extended") {
        if let Some(m) = PTT_EXTENDED_RX.find(title) {
            r.extended = true;
            note_idx!(Some(m.start()));
        }
    }

    static PTT_THEATRICAL_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?-u)Theatrical(?:[. ]Cut)?").unwrap());
    if contains_bytes(b, b"Theatrical") {
        if let Some(m) = PTT_THEATRICAL_RX.find(title) {
            r.theatrical = true;
            note_idx!(Some(m.start()));
        }
    }

    static PTT_UNCUT_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\bUNCUT\b").unwrap());
    if contains_ascii_ci(b, b"uncut") {
        if let Some(m) = PTT_UNCUT_RX.find(title) {
            r.uncut = true;
            note_idx!(Some(m.start()));
        }
    }

    static PTT_OPENMATTE_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)OPEN[. ]MATTE").unwrap());
    if contains_ascii_ci(b, b"open") {
        if let Some(m) = PTT_OPENMATTE_RX.find(title) {
            r.openmatte = true;
            note_idx!(Some(m.start()));
        }
    }

    static PTT_HARDCODED_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?-u)HC|HARDCODED").unwrap());
    if contains_bytes(b, b"HC") || contains_bytes(b, b"HARDCODED") {
        if let Some(m) = PTT_HARDCODED_RX.find(title) {
            r.hardcoded = true;
            note_idx!(Some(m.start()));
        }
    }

    static PTT_PROPER_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i)\b(?:REAL[. _-])?PROPER\b").unwrap());
    if contains_ascii_ci(b, b"proper") {
        if let Some(m) = PTT_PROPER_RX.find(title) {
            r.proper = true;
            note_idx!(Some(m.start()));
        }
    }

    static PTT_REPACK_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)REPACK|RERIP").unwrap());
    if contains_ascii_ci(b, b"repack") || contains_ascii_ci(b, b"rerip") {
        if let Some(m) = PTT_REPACK_RX.find(title) {
            r.repack = true;
            note_idx!(Some(m.start()));
        }
    }

    static PTT_REMASTERED_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)\bRemaster(?:ed)?\b").unwrap());
    if contains_ascii_ci(b, b"remaster") {
        if let Some(m) = PTT_REMASTERED_RX.find(title) {
            r.remastered = true;
            note_idx!(Some(m.start()));
        }
    }

    static PTT_UNRATED_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)\bunrated|uncensored\b").unwrap());
    if contains_ascii_ci(b, b"unrated") || contains_ascii_ci(b, b"uncensored") {
        if let Some(m) = PTT_UNRATED_RX.find(title) {
            r.unrated = true;
            note_idx!(Some(m.start()));
        }
    }

    static PTT_CRITERION_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?-u)\bCriterion\b").unwrap());
    if contains_bytes(b, b"Criterion") {
        if let Some(m) = PTT_CRITERION_RX.find(title) {
            r.criterion = true;
            note_idx!(Some(m.start()));
        }
    }

    static PTT_CODEC_265_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)h[-. ]?265|hevc").unwrap());
    static PTT_CODEC_264_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)h[-. ]?264|avc").unwrap());
    static PTT_CODEC_OTHER_RX: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r"(?i-u)dvix|mpeg2|divx|xvid|x[-. ]?26[45]").unwrap()
    });
    let codec_match = (contains_ascii_ci(b, b"hevc") || contains_bytes(b, b"265"))
        .then(|| PTT_CODEC_265_RX.find(title))
        .flatten()
        .map(|m| ("h265", m))
        .or_else(|| {
            (contains_ascii_ci(b, b"avc") || contains_bytes(b, b"264"))
                .then(|| PTT_CODEC_264_RX.find(title))
                .flatten()
                .map(|m| ("h264", m))
        });
    if let Some((codec, m)) = codec_match {
        r.codec = Some(codec.to_owned());
        note_idx!(Some(m.start()));
    } else if contains_bytes(b, b"26")
        || contains_ascii_ci(b, b"divx")
        || contains_ascii_ci(b, b"dvix")
        || contains_ascii_ci(b, b"mpeg2")
        || contains_ascii_ci(b, b"xvid")
    {
        if let Some(m) = PTT_CODEC_OTHER_RX.find(title) {
            let cleaned: String = m
                .as_str()
                .chars()
                .filter(|c| !matches!(*c, ' ' | '.' | '-'))
                .map(|c| c.to_ascii_lowercase())
                .collect();
            r.codec = Some(cleaned);
            note_idx!(Some(m.start()));
        }
    }

    static PTT_CHANNELS_DOT_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?-u)\d+[.\s](?:1|0)\b").unwrap());
    static PTT_CHANNELS_2CH_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?-u)2ch").unwrap());
    static PTT_CHANNELS_6CH_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?-u)6ch").unwrap());
    static PTT_CHANNELS_8CH_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?-u)8ch").unwrap());
    if b.windows(2)
        .any(|w| w[0].is_ascii_digit() && (w[1] == b'.' || w[1] == b' '))
    {
        if let Some(m) = PTT_CHANNELS_DOT_RX.find(title) {
            let s = m.as_str();
            let parsed = if s.as_bytes().contains(&b' ') {
                s.replace(' ', ".").parse::<f64>()
            } else {
                s.parse::<f64>()
            };
            if let Ok(v) = parsed {
                r.channels = Some(v);
            }
            note_idx!(Some(m.start()));
        }
    }
    if r.channels.is_none() && contains_bytes(b, b"ch") {
        if let Some(m) = PTT_CHANNELS_2CH_RX.find(title) {
            r.channels = Some(2.0);
            note_idx!(Some(m.start()));
        } else if let Some(m) = PTT_CHANNELS_6CH_RX.find(title) {
            r.channels = Some(5.1);
            note_idx!(Some(m.start()));
        } else if let Some(m) = PTT_CHANNELS_8CH_RX.find(title) {
            r.channels = Some(7.1);
            note_idx!(Some(m.start()));
        }
    }

    static PTT_BITDEPTH_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)\b(8|10|12|16|24)[-\s.]?bits?\b").unwrap());
    if contains_ascii_ci(b, b"bit") {
        if let Some(c) = PTT_BITDEPTH_RX.captures(title) {
            if let Some(m) = c.get(1) {
                if let Ok(v) = m.as_str().parse::<u8>() {
                    r.bitdepth = Some(v);
                }
            }
            note_idx!(c.get(0).map(|m| m.start()));
        }
    }

    static PTT_GROUP_RX: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r"(?i-u)-[ \(\[]*(?:\w+[ \]\)]+)?(\w+(?:\.\w+)?)[\)\]]?(?:\.(?:mkv|mp4))?$")
            .unwrap()
    });
    if let Some(dash_pos) = title.rfind('-') {
        let tail = &title[dash_pos..];
        if let Some(c) = PTT_GROUP_RX.captures(tail) {
            if let Some(m) = c.get(1) {
                let candidate = m.as_str();
                if !candidate.eq_ignore_ascii_case("mkv") && !candidate.eq_ignore_ascii_case("mp4")
                {
                    r.group = Some(candidate.to_string());
                    note_idx!(c.get(0).map(|m| dash_pos + m.start()));
                }
            }
        }
    }

    static PTT_SEASON_XALL_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)([0-9]{1,2})xall").unwrap());
    static PTT_SEASON_SE_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)S([0-9]{1,2}) ?E[0-9]{1,2}").unwrap());
    static PTT_SEASON_X_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?-u)([0-9]{1,2})x[0-9]{1,2}").unwrap());
    static PTT_SEASON_WORD_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)(?:Saison|Season)[. _-]?([0-9]{1,2})").unwrap());
    static PTT_SEASON_S_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)\bS([0-9]{1,2})([0-9])?").unwrap());
    let has_s_digit = b
        .windows(2)
        .any(|w| (w[0] == b's' || w[0] == b'S') && w[1].is_ascii_digit());
    let has_digit_x = b
        .windows(2)
        .any(|w| w[0].is_ascii_digit() && w[1] == b'x');
    if contains_ascii_ci(b, b"xall") {
        if let Some(c) = PTT_SEASON_XALL_RX.captures(title) {
            if let Some(m) = c.get(1) {
                r.season = m.as_str().parse().ok();
                note_idx!(c.get(0).map(|m| m.start()));
            }
        }
    }
    if r.season.is_none() && has_s_digit && b.iter().any(|&c| c == b'e' || c == b'E') {
        if let Some(c) = PTT_SEASON_SE_RX.captures(title) {
            if let Some(m) = c.get(1) {
                r.season = m.as_str().parse().ok();
                note_idx!(c.get(0).map(|m| m.start()));
            }
        }
    }
    if r.season.is_none() && has_digit_x {
        if let Some(c) = PTT_SEASON_X_RX.captures(title) {
            if let Some(m) = c.get(1) {
                r.season = m.as_str().parse().ok();
                note_idx!(c.get(0).map(|m| m.start()));
            }
        }
    }
    if r.season.is_none() && (contains_ascii_ci(b, b"season") || contains_ascii_ci(b, b"saison")) {
        if let Some(c) = PTT_SEASON_WORD_RX.captures(title) {
            if let Some(m) = c.get(1) {
                r.season = m.as_str().parse().ok();
                note_idx!(c.get(0).map(|m| m.start()));
            }
        }
    }
    if r.season.is_none() && has_s_digit {
        if let Some(c) = PTT_SEASON_S_RX.captures(title) {
            if c.get(2).is_none() {
                if let Some(m) = c.get(1) {
                    r.season = m.as_str().parse().ok();
                    note_idx!(c.get(0).map(|m| m.start()));
                }
            }
        }
    }

    static PTT_EPISODE_SE_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)S[0-9]{1,2} ?E([0-9]{1,5})").unwrap());
    static PTT_EPISODE_X_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?-u)[0-9]{1,2}x([0-9]{1,5})").unwrap());
    static PTT_EPISODE_EP_RX: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r"(?i)[e\u{00E9}]p(?:isode)?[. _-]?([0-9]{1,5})").unwrap()
    });
    if has_s_digit && b.iter().any(|&c| c == b'e' || c == b'E') {
        if let Some(c) = PTT_EPISODE_SE_RX.captures(title) {
            if let Some(m) = c.get(1) {
                r.episode = m.as_str().parse().ok();
                note_idx!(c.get(0).map(|m| m.start()));
            }
        }
    }
    if r.episode.is_none() && has_digit_x {
        if let Some(c) = PTT_EPISODE_X_RX.captures(title) {
            if let Some(m) = c.get(1) {
                r.episode = m.as_str().parse().ok();
                note_idx!(c.get(0).map(|m| m.start()));
            }
        }
    }
    if r.episode.is_none()
        && (contains_ascii_ci(b, b"ep")
            || contains_bytes(b, "\u{00E9}p".as_bytes())
            || contains_bytes(b, "\u{00C9}p".as_bytes()))
    {
        if let Some(c) = PTT_EPISODE_EP_RX.captures(title) {
            if let Some(m) = c.get(1) {
                r.episode = m.as_str().parse().ok();
                note_idx!(c.get(0).map(|m| m.start()));
            }
        }
    }

    let raw_title = if end_of_title <= title.len() {
        let mut cut = end_of_title;
        while cut > 0 && !title.is_char_boundary(cut) {
            cut -= 1;
        }
        &title[..cut]
    } else {
        title
    };
    r.title = clean_title(raw_title);
    r
}

fn clean_title(raw: &str) -> String {
    let mut s = raw.trim_matches('.');
    s = s.trim_end_matches(['(', '_']);
    if let Some(stripped) = s.strip_suffix("- ") {
        s = stripped;
    }
    let s = s.trim();
    let replace_dots = !s.contains(' ') && s.contains('.');
    if !replace_dots && !s.contains('_') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        if ch == '_' || (replace_dots && ch == '.') {
            out.push(' ');
        } else {
            out.push(ch);
        }
    }
    let trimmed = out.trim_end_matches(['(', '_']);
    let trimmed = trimmed.strip_suffix("- ").unwrap_or(trimmed).trim();
    trimmed.to_string()
}

pub fn parse_stream(stream: Stream) -> ParsedStream {
    let filename_line = extract_filename_line(&stream);
    let title_part = stream.title.as_deref().unwrap_or("");
    let desc_part = stream.description.as_deref().unwrap_or("");
    let name_part = stream.name.as_deref().unwrap_or("");
    let cap = filename_line.len() + title_part.len() + desc_part.len() + name_part.len() + 3;
    let mut text = String::with_capacity(cap);
    for part in [filename_line.as_str(), title_part, desc_part, name_part] {
        if !part.is_empty() {
            if !text.is_empty() {
                text.push(' ');
            }
            text.push_str(part);
        }
    }
    let ptt_input = if !filename_line.is_empty() {
        filename_line.as_str()
    } else {
        text.as_str()
    };
    let mut ptt = ptt_parse(ptt_input);

    let tb = text.as_bytes();
    let resolution = map_resolution(ptt.resolution.as_deref());
    let hdr_format = detect_hdr(&text);
    let codec = map_codec(ptt.codec.as_deref().unwrap_or(""));
    let source = detect_source(&text);
    let audio = parse_audio(&text, &ptt);
    let audio_languages = parse_languages(&text);
    let bh = stream.behavior_hints.as_ref();
    let video_size_hint = bh.and_then(|v| v.get("videoSize")).and_then(|v| v.as_u64());
    let size = parse_size(&text, video_size_hint);
    let seeders = parse_seeders(&text);
    let binge_group = bh.and_then(|v| v.get("bingeGroup")).and_then(|v| v.as_str());
    let cached = parse_cache_flags(
        &text,
        binge_group,
        Some(stream.addon_name.as_str()),
        stream.url.as_deref(),
    );
    let in_library: BTreeMap<String, bool> = BTreeMap::new();
    let filename_hint = bh
        .and_then(|v| v.get("filename").or_else(|| v.get("fileName")))
        .and_then(|v| v.as_str());
    let container = parse_container(filename_hint, &filename_line, &text);
    let release_group = ptt.group.take();
    let release_group_normalized = release_group.as_ref().map(|g| {
        g.chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .map(|c| c.to_ascii_uppercase())
            .collect::<String>()
    });
    let remux = contains_ascii_ci(tb, b"remux") && REMUX_RX.is_match(&text);
    let edition = parse_edition(&text, &ptt);
    let year = ptt.year;
    let year_range = parse_year_range(&text);
    let season = ptt.season;
    let episode = ptt.episode;
    let season_pack = parse_season_pack(&text, &ptt);
    let disc_index = parse_disc(&text);
    let repack_iteration = parse_repack_iteration(&text, &ptt);
    let proper = ptt.proper;
    let hardcoded = ptt.hardcoded
        || ((contains_ascii_ci(tb, b"hc") || contains_ascii_ci(tb, b"hard"))
            && HARDCODED_RX.is_match(&text));
    let anime_hash = parse_anime_hash(&text);
    let scam_score = compute_scam_score(source, resolution, size);

    let parsed_title = if !ptt.title.is_empty() {
        std::mem::take(&mut ptt.title)
    } else if !filename_line.is_empty() {
        slice_chars(&filename_line, 100)
    } else {
        slice_chars(&text, 100)
    };
    let episode_title = parse_episode_title(&filename_line, ptt.season, ptt.episode);

    ParsedStream {
        stream,
        parsed_title,
        episode_title,
        resolution,
        hdr_format,
        codec,
        source,
        audio,
        audio_languages,
        size,
        seeders,
        cached,
        in_library,
        container,
        release_group,
        release_group_normalized,
        remux,
        edition,
        year,
        year_range,
        season,
        episode,
        season_pack,
        disc_index,
        repack_iteration,
        proper,
        hardcoded,
        anime_hash,
        scam_score,
    }
}

fn slice_chars(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

pub fn is_trusted_group(normalized: Option<&str>) -> bool {
    matches!(normalized, Some(n) if TRUSTED_GROUPS.contains(n))
}

fn map_resolution(r: Option<&str>) -> Resolution {
    let Some(r) = r else { return Resolution::SD };
    let b = r.as_bytes();
    if contains_bytes(b, b"2160")
        || r.eq_ignore_ascii_case("4k")
        || r.eq_ignore_ascii_case("uhd")
    {
        return Resolution::UHD;
    }
    if contains_bytes(b, b"1080") {
        return Resolution::P1080;
    }
    if contains_bytes(b, b"720") {
        return Resolution::P720;
    }
    if contains_bytes(b, b"480") {
        return Resolution::P480;
    }
    Resolution::SD
}

fn detect_hdr(text: &str) -> Option<HdrFormat> {
    let tb = text.as_bytes();
    if !contains_ascii_ci(tb, b"hdr")
        && !contains_ascii_ci(tb, b"dv")
        && !contains_ascii_ci(tb, b"dovi")
        && !contains_ascii_ci(tb, b"dolby")
        && !contains_ascii_ci(tb, b"hlg")
    {
        return None;
    }
    HDR_SET
        .matches(text)
        .iter()
        .next()
        .map(|idx| HDR_LABELS[idx])
}

fn map_codec(c: &str) -> Codec {
    let b = c.as_bytes();
    if contains_bytes(b, b"265") || c.eq_ignore_ascii_case("hevc") {
        return Codec::Hevc;
    }
    if contains_bytes(b, b"264") || c.eq_ignore_ascii_case("avc") {
        return Codec::Avc;
    }
    if contains_ascii_ci(b, b"av1") {
        return Codec::Av1;
    }
    if contains_ascii_ci(b, b"vp9") {
        return Codec::Vp9;
    }
    if contains_ascii_ci(b, b"mpeg") {
        return Codec::Mpeg2;
    }
    Codec::Other
}

fn detect_source(text: &str) -> Source {
    SOURCE_SET
        .matches(text)
        .iter()
        .next()
        .map(|idx| SOURCE_LABELS[idx])
        .unwrap_or(Source::Other)
}

fn parse_audio(text: &str, ptt: &PttResult) -> AudioInfo {
    let tb = text.as_bytes();
    let codec = AUDIO_CODEC_SET
        .matches(text)
        .iter()
        .next()
        .map(|idx| AUDIO_CODEC_LABELS[idx])
        .unwrap_or(AudioCodec::Other);
    let channels = if tb.contains(&b'.') {
        if let Some(c) = CHANNELS_RX.captures(text) {
            map_channels(c.get(1).unwrap().as_str())
        } else if let Some(ch) = ptt.channels {
            map_channels_f64(ch)
        } else {
            2
        }
    } else if let Some(ch) = ptt.channels {
        map_channels_f64(ch)
    } else {
        2
    };
    let bit_depth = if contains_ascii_ci(tb, b"bit") {
        BIT_DEPTH_RX
            .captures(text)
            .and_then(|c| c.get(1)?.as_str().parse::<u8>().ok())
            .or(ptt.bitdepth)
    } else {
        ptt.bitdepth
    };
    AudioInfo {
        codec,
        channels,
        bit_depth,
    }
}

fn map_channels_f64(v: f64) -> u16 {
    if (v - 7.1).abs() < 0.05 {
        8
    } else if (v - 6.1).abs() < 0.05 {
        7
    } else if (v - 5.1).abs() < 0.05 {
        6
    } else if (v - 2.1).abs() < 0.05 {
        3
    } else {
        2
    }
}

fn map_channels(label: &str) -> u16 {
    match label {
        "7.1" => 8,
        "6.1" => 7,
        "5.1" => 6,
        "2.1" => 3,
        _ => 2,
    }
}

#[inline]
fn is_iso_pair_delim(b: u8) -> bool {
    matches!(b, b'.' | b'-' | b'_' | b'[' | b']' | b'(' | b')') || b.is_ascii_whitespace()
}

fn parse_languages(text: &str) -> Vec<String> {
    let mut out: Vec<&'static str> = Vec::new();
    let mut seen: HashSet<&'static str> = HashSet::new();
    let mut iso_hits: Vec<&'static str> = Vec::new();
    let mut has_multi = false;
    let mut buf = [0u8; 16];
    let tb = text.as_bytes();
    let len = tb.len();

    let mut i = 0;
    while i < len {
        let b = tb[i];
        if b.is_ascii_alphabetic() {
            let start = i;
            i += 1;
            while i < len && (tb[i].is_ascii_alphanumeric() || tb[i] == b'_') {
                i += 1;
            }
            let tok_len = i - start;
            let word_before_ok = start == 0 || !(tb[start - 1].is_ascii_alphanumeric() || tb[start - 1] == b'_');
            if word_before_ok && (2..=12).contains(&tok_len) {
                for j in 0..tok_len {
                    buf[j] = tb[start + j].to_ascii_uppercase();
                }
                if let Ok(upper) = std::str::from_utf8(&buf[..tok_len]) {
                    if let Some(&mapped) = LANG_TOKENS.get(upper) {
                        if seen.insert(mapped) {
                            out.push(mapped);
                        }
                    } else if upper == "MULTI" || upper == "DUAL" {
                        has_multi = true;
                    }
                }
            }
            // Check 2-letter ISO pairs within this word slice (split on `_` too, preserving original regex order after LANG_TOKENS)
            let mut k = start;
            while k < i {
                if tb[k] == b'_' {
                    k += 1;
                    continue;
                }
                let sub_start = k;
                while k < i && tb[k] != b'_' {
                    k += 1;
                }
                if k - sub_start == 2 {
                    let prev_ok = sub_start == 0 || is_iso_pair_delim(tb[sub_start - 1]);
                    let next_ok = k == len || is_iso_pair_delim(tb[k]);
                    if prev_ok && next_ok {
                        let pair_bytes = [
                            tb[sub_start].to_ascii_uppercase(),
                            tb[sub_start + 1].to_ascii_uppercase(),
                        ];
                        if let Ok(upper) = std::str::from_utf8(&pair_bytes) {
                            if let Some(&lang) = ISO_PAIR_TO_LANGUAGE.get(upper) {
                                iso_hits.push(lang);
                            }
                        }
                    }
                }
            }
        } else {
            i += 1;
        }
    }

    if tb.contains(&0xF0) {
        let mut prev_ri: Option<u32> = None;
        for ch in text.chars() {
            let cp = ch as u32;
            if (0x1F1E6..=0x1F1FF).contains(&cp) {
                if let Some(a) = prev_ri {
                    let ca = (a - 0x1F1E6 + 65) as u8;
                    let cb = (cp - 0x1F1E6 + 65) as u8;
                    let code_bytes = [ca, cb];
                    if let Ok(code) = std::str::from_utf8(&code_bytes) {
                        if let Some(&lang) = FLAG_TO_LANGUAGE.get(code) {
                            if seen.insert(lang) {
                                out.push(lang);
                            }
                        }
                    }
                    prev_ri = None;
                } else {
                    prev_ri = Some(cp);
                }
            } else {
                prev_ri = None;
            }
        }
    }

    for lang in iso_hits {
        if seen.insert(lang) {
            out.push(lang);
        }
    }

    if out.len() > 1 {
        let mut v = Vec::with_capacity(out.len() + 1);
        v.push("Multi".to_string());
        for s in out {
            v.push(s.to_string());
        }
        return v;
    }
    if out.len() == 1 {
        return vec![out[0].to_string()];
    }
    if has_multi {
        return vec!["Multi".to_string()];
    }
    Vec::new()
}

fn parse_episode_title(filename: &str, season: Option<i32>, episode: Option<i32>) -> Option<String> {
    let (Some(s), Some(e)) = (season, episode) else {
        return None;
    };
    let code = format!("S{:02}E{:02}", s, e);
    let idx = find_ascii_ci(filename.as_bytes(), code.as_bytes())?;
    let mut after_bytes_offset = idx + code.len();
    while after_bytes_offset < filename.len() && !filename.is_char_boundary(after_bytes_offset) {
        after_bytes_offset += 1;
    }
    let after = filename[after_bytes_offset..].trim_start_matches(['.', '-', '_', ' ', '\t']);
    let cut = if let Some(m) = QUALITY_STOP_RX.find(after) {
        m.start()
    } else {
        after.len()
    };
    let after = if cut > 0 { &after[..cut] } else { after };
    let mut cleaned = String::with_capacity(after.len());
    let mut prev_space = true;
    for ch in after.chars() {
        if matches!(ch, '.' | '-' | '_') || ch.is_whitespace() {
            if !prev_space {
                cleaned.push(' ');
                prev_space = true;
            }
        } else {
            cleaned.push(ch);
            prev_space = false;
        }
    }
    if cleaned.ends_with(' ') {
        cleaned.pop();
    }
    let char_count = cleaned.chars().count();
    if !(2..=80).contains(&char_count) {
        return None;
    }
    if EPTITLE_BAD_RX.is_match(&cleaned) {
        return None;
    }
    Some(cleaned)
}

#[inline]
fn find_ascii_ci(haystack: &[u8], needle_upper: &[u8]) -> Option<usize> {
    let n = needle_upper.len();
    if n == 0 {
        return Some(0);
    }
    if haystack.len() < n {
        return None;
    }
    let first = needle_upper[0];
    let first_lower = first.to_ascii_lowercase();
    let limit = haystack.len() - n;
    let mut i = 0;
    while i <= limit {
        let b = haystack[i];
        if b == first || b == first_lower {
            let mut j = 1;
            while j < n && haystack[i + j].to_ascii_uppercase() == needle_upper[j] {
                j += 1;
            }
            if j == n {
                return Some(i);
            }
        }
        i += 1;
    }
    None
}

#[inline]
fn match_container_ext(ext: &[u8]) -> Option<Container> {
    if ext.eq_ignore_ascii_case(b"mkv") {
        Some(Container::Mkv)
    } else if ext.eq_ignore_ascii_case(b"mp4") {
        Some(Container::Mp4)
    } else if ext.eq_ignore_ascii_case(b"m4v") {
        Some(Container::M4v)
    } else if ext.eq_ignore_ascii_case(b"avi") {
        Some(Container::Avi)
    } else if ext.eq_ignore_ascii_case(b"webm") {
        Some(Container::Webm)
    } else if ext.eq_ignore_ascii_case(b"mov") {
        Some(Container::Mov)
    } else if ext.eq_ignore_ascii_case(b"ts") {
        Some(Container::Ts)
    } else if ext.eq_ignore_ascii_case(b"wmv") {
        Some(Container::Wmv)
    } else {
        None
    }
}

fn parse_container(
    filename_hint: Option<&str>,
    filename_line: &str,
    text: &str,
) -> Option<Container> {
    for src in [filename_hint, Some(filename_line), Some(text)].into_iter().flatten() {
        let sb = src.as_bytes();
        if sb.is_empty() || !sb.contains(&b'.') {
            continue;
        }
        if let Some(dot) = sb.iter().rposition(|&b| b == b'.') {
            let ext = &sb[dot + 1..];
            if (2..=4).contains(&ext.len()) {
                if let Some(c) = match_container_ext(ext) {
                    return Some(c);
                }
            }
        }
        if let Some(c) = CONTAINER_RX.captures(src) {
            if let Some(container) = match_container_ext(c.get(1).unwrap().as_str().as_bytes()) {
                return Some(container);
            }
        }
    }
    None
}

#[inline]
fn is_torrentio_noise(c: char) -> bool {
    c.is_whitespace()
        || matches!(
            c,
            '\u{1F464}'
                | '\u{1F465}'
                | '\u{1F4BE}'
                | '\u{1F4E6}'
                | '\u{26A1}'
                | '\u{1F310}'
                | '\u{1F4FA}'
                | '\u{1F3AC}'
                | '\u{1F50A}'
        )
}

fn extract_filename_line(stream: &Stream) -> String {
    let filename = stream.behavior_hints.as_ref().and_then(|v| {
        v.get("filename")
            .and_then(|x| x.as_str())
            .or_else(|| v.get("fileName").and_then(|x| x.as_str()))
    });

    let mut best: &str = "";
    let mut best_score = i64::MIN;
    for src in [
        stream.title.as_deref(),
        filename,
        stream.description.as_deref(),
        stream.name.as_deref(),
    ]
    .into_iter()
    .flatten()
    {
        if src.is_empty() {
            continue;
        }
        for line in src.split(['\n', '\r']) {
            if line.is_empty() {
                continue;
            }
            let trimmed = line.trim_matches(is_torrentio_noise);
            if trimmed.is_empty() {
                continue;
            }
            let s = filename_score(trimmed);
            if s > best_score {
                best_score = s;
                best = trimmed;
            }
        }
    }
    best.to_string()
}

#[inline]
fn starts_with_word_ci(s: &str, prefix: &str) -> bool {
    if s.len() < prefix.len() {
        return false;
    }
    let head = &s.as_bytes()[..prefix.len()];
    if !head.eq_ignore_ascii_case(prefix.as_bytes()) {
        return false;
    }
    match s.as_bytes().get(prefix.len()) {
        None => true,
        Some(b) => !(b.is_ascii_alphanumeric() || *b == b'_'),
    }
}

fn filename_score(line: &str) -> i64 {
    if line.len() < 8 {
        return -100;
    }
    let char_count = if line.is_ascii() {
        line.len()
    } else {
        let c = line.chars().count();
        if c < 8 {
            return -100;
        }
        c
    };

    for prefix in [
        "torrentio",
        "comet",
        "mediafusion",
        "aiostreams",
        "knightcrawler",
        "jackettio",
        "torbox",
    ] {
        if starts_with_word_ci(line, prefix) {
            return -100;
        }
    }
    if line.len() <= 5 {
        for q in ["4k", "1080p", "720p", "480p", "sd", "hd", "hdr", "dv", "uhd"] {
            if line.eq_ignore_ascii_case(q) {
                return -100;
            }
        }
    }
    if let Some(first) = line.chars().next() {
        if matches!(
            first,
            '\u{1F464}'
                | '\u{1F465}'
                | '\u{1F4BE}'
                | '\u{1F4E6}'
                | '\u{26A1}'
                | '\u{1F310}'
                | '\u{1F4FA}'
                | '\u{1F3AC}'
                | '\u{1F50A}'
        ) {
            return -100;
        }
    }
    let lb = line.as_bytes();
    if (lb[0] == b's' || lb[0] == b'S' || lb[0] == b'p' || lb[0] == b'P' || lb[0] == b'l' || lb[0] == b'L')
        && FN_LABEL_PREFIX_RX.is_match(line)
    {
        return -50;
    }
    if lb[0] == b'[' && FN_LIBRARY_LABEL_RX.is_match(line) {
        return -50;
    }

    let matches = FN_TECH_SET.matches(line);
    let has_year = matches.matched(0);
    let has_resolution = matches.matched(1) || matches.matched(2);
    let has_episode = matches.matched(3);
    let has_source = matches.matched(4);
    let has_codec = matches.matched(5);
    let has_container = matches.matched(6);
    let has_dots = lb.iter().filter(|&&b| b == b'.').count() >= 3;
    let technical_markers = (has_year as u8)
        + (has_resolution as u8)
        + (has_episode as u8)
        + (has_source as u8)
        + (has_codec as u8)
        + (has_container as u8)
        + (has_dots as u8);
    if technical_markers == 0 {
        return -20;
    }
    let mut s: i64 = 0;
    if char_count >= 20 {
        s += 2;
    }
    if has_dots {
        s += 3;
    }
    if has_year {
        s += 2;
    }
    if has_resolution {
        s += 2;
    }
    if has_episode {
        s += 3;
    }
    if has_source {
        s += 3;
    }
    if has_codec {
        s += 1;
    }
    if has_container {
        s += 2;
    }
    s
}

fn parse_size(text: &str, hint: Option<u64>) -> Option<u64> {
    if let Some(h) = hint {
        if h > 0 {
            return Some(h);
        }
    }
    if !text.as_bytes().iter().any(|&b| b == b'B' || b == b'b') {
        return None;
    }
    let c = SIZE_RX.captures(text)?;
    let n: f64 = c.get(1)?.as_str().parse().ok()?;
    let first = c.get(2)?.as_str().as_bytes().first().copied()?;
    let bytes = match first {
        b't' | b'T' => n * (1024f64.powi(4)),
        b'g' | b'G' => n * (1024f64.powi(3)),
        b'm' | b'M' => n * (1024f64.powi(2)),
        _ => return None,
    };
    Some(bytes.round() as u64)
}

fn parse_seeders(text: &str) -> Option<u32> {
    let tb = text.as_bytes();
    if !tb.contains(&0xF0) && !tb.contains(&b's') && !tb.contains(&b'S') {
        return None;
    }
    let c = SEEDERS_RX.captures(text)?;
    c.get(1)?.as_str().parse().ok()
}

fn strip_invisibles(text: &str) -> Cow<'_, str> {
    if !text.as_bytes().iter().any(|&b| b == 0xE2 || b == 0xEF) {
        return Cow::Borrowed(text);
    }
    let needs_strip = text.chars().any(|c| {
        matches!(
            c,
            '\u{200B}' | '\u{200C}' | '\u{200D}' | '\u{2060}' | '\u{FEFF}' | '\u{FE0F}'
        )
    });
    if !needs_strip {
        return Cow::Borrowed(text);
    }
    let out: String = text
        .chars()
        .filter(|&c| {
            !matches!(
                c,
                '\u{200B}' | '\u{200C}' | '\u{200D}' | '\u{2060}' | '\u{FEFF}' | '\u{FE0F}'
            )
        })
        .collect();
    Cow::Owned(out)
}

#[inline]
fn skip_ws(s: &str) -> &str {
    s.trim_start_matches(char::is_whitespace)
}

#[inline]
fn ends_word_boundary(rest: &str) -> bool {
    match rest.chars().next() {
        None => true,
        Some(c) => !(c.is_alphanumeric() || c == '_'),
    }
}

#[inline]
fn starts_word_boundary(prefix: &str) -> bool {
    match prefix.chars().next_back() {
        None => true,
        Some(c) => !(c.is_alphanumeric() || c == '_'),
    }
}

#[inline]
fn match_ci_word<'a>(s: &'a str, kw: &str) -> Option<&'a str> {
    if s.len() >= kw.len()
        && s.as_bytes()[..kw.len()].eq_ignore_ascii_case(kw.as_bytes())
        && ends_word_boundary(&s[kw.len()..])
    {
        Some(&s[kw.len()..])
    } else {
        None
    }
}

#[inline]
fn match_ci_prefix<'a>(s: &'a str, kw: &str) -> Option<&'a str> {
    if s.len() >= kw.len() && s.as_bytes()[..kw.len()].eq_ignore_ascii_case(kw.as_bytes()) {
        Some(&s[kw.len()..])
    } else {
        None
    }
}

#[inline]
fn match_service_after_emoji(mut s: &str, cached: bool) -> Option<&'static str> {
    s = skip_ws(s);
    if cached {
        if let Some(rest) = match_ci_prefix(s, "cached")
            .or_else(|| match_ci_prefix(s, "instant"))
            .or_else(|| match_ci_prefix(s, "ready"))
        {
            let rest2 = skip_ws(rest);
            if let Some(after_on) = match_ci_prefix(rest2, "on") {
                if !after_on.is_empty() && after_on.chars().next().is_some_and(char::is_whitespace) {
                    s = skip_ws(after_on);
                } else {
                    s = rest2;
                }
            } else {
                s = rest2;
            }
        }
    } else {
        let mut matched_kw = None;
        for kw in ["need_cache", "need-cache", "need cache", "need_to_cache", "need-to-cache", "need to cache"] {
            if let Some(r) = match_ci_prefix(s, kw) {
                matched_kw = Some(r);
                break;
            }
        }
        if matched_kw.is_none() {
            if let Some(r) = match_ci_prefix(s, "download") {
                let r2 = skip_ws(r);
                if let Some(after_via) = match_ci_prefix(r2, "via") {
                    if after_via.chars().next().is_some_and(char::is_whitespace) {
                        matched_kw = Some(after_via);
                    } else {
                        matched_kw = Some(r);
                    }
                } else {
                    matched_kw = Some(r);
                }
            } else if let Some(r) = match_ci_prefix(s, "not") {
                let r2 = skip_ws(r);
                if r2.len() != r.len() {
                    if let Some(after_ready) = match_ci_prefix(r2, "ready") {
                        matched_kw = Some(after_ready);
                    }
                }
            } else if let Some(r) = match_ci_prefix(s, "uncached") {
                let r2 = skip_ws(r);
                if let Some(after_on) = match_ci_prefix(r2, "on") {
                    if after_on.chars().next().is_some_and(char::is_whitespace) {
                        matched_kw = Some(after_on);
                    } else {
                        matched_kw = Some(r);
                    }
                } else {
                    matched_kw = Some(r);
                }
            }
        }
        if let Some(r) = matched_kw {
            s = skip_ws(r);
        }
    }

    // Match service name (matching original alternation order/patterns).
    let b = s.as_bytes();
    if b.len() >= 10 && b[..4].eq_ignore_ascii_case(b"real") {
        let off = if matches!(b[4], b' ' | b'-' | b'_' | b'\t') { 5 } else { 4 };
        if b.len() >= off + 6 && b[off..off + 6].eq_ignore_ascii_case(b"debrid") {
            return Some("rd");
        }
    }
    if b.len() >= 2 && b[..2].eq_ignore_ascii_case(b"rd") {
        return Some("rd");
    }
    if b.len() >= 6 && b[..6].eq_ignore_ascii_case(b"torbox") {
        return Some("tb");
    }
    if b.len() >= 2 && b[..2].eq_ignore_ascii_case(b"tb") {
        return Some("tb");
    }
    if b.len() >= 9 && b[..3].eq_ignore_ascii_case(b"all") {
        let off = if matches!(b[3], b' ' | b'-' | b'_' | b'\t') { 4 } else { 3 };
        if b.len() >= off + 6 && b[off..off + 6].eq_ignore_ascii_case(b"debrid") {
            return Some("ad");
        }
    }
    if b.len() >= 2 && b[..2].eq_ignore_ascii_case(b"ad") {
        return Some("ad");
    }
    if b.len() >= 10 && b[..10].eq_ignore_ascii_case(b"premiumize") {
        return Some("pm");
    }
    if b.len() >= 2 && b[..2].eq_ignore_ascii_case(b"pm") {
        return Some("pm");
    }
    if b.len() >= 10 && b[..6].eq_ignore_ascii_case(b"debrid") {
        let off = if matches!(b[6], b' ' | b'-' | b'_' | b'\t') { 7 } else { 6 };
        if b.len() >= off + 4 && b[off..off + 4].eq_ignore_ascii_case(b"link") {
            return Some("dl");
        }
    }
    if b.len() >= 2 && b[..2].eq_ignore_ascii_case(b"dl") {
        return Some("dl");
    }
    None
}

#[inline]
fn has_mediafusion_service_before(prefix: &str) -> bool {
    let trimmed = prefix.trim_end_matches(char::is_whitespace);
    if trimmed.is_empty() {
        return false;
    }
    let tb = trimmed.as_bytes();
    let mut start = tb.len();
    while start > 0 && (tb[start - 1].is_ascii_alphanumeric() || tb[start - 1] == b'-') {
        start -= 1;
    }
    if start == tb.len() {
        return false;
    }
    let tok = &trimmed[start..];
    if !starts_word_boundary(&trimmed[..start]) {
        return false;
    }
    let mut buf = [0u8; 12];
    if tok.len() > buf.len() {
        return false;
    }
    for (i, &c) in tok.as_bytes().iter().enumerate() {
        buf[i] = c.to_ascii_lowercase();
    }
    matches!(
        &buf[..tok.len()],
        b"rd"
            | b"tb"
            | b"trb"
            | b"ad"
            | b"pm"
            | b"dl"
            | b"oc"
            | b"ed"
            | b"st"
            | b"dbd"
            | b"db"
            | b"pkp"
            | b"pp"
            | b"sdr"
            | b"sab"
            | b"nzb"
            | b"dav"
            | b"en"
            | b"nntp"
            | b"qb-wd"
            | b"putio"
            | b"offcloud"
            | b"easydebrid"
    )
}

fn parse_cache_flags(
    raw_text: &str,
    binge_group: Option<&str>,
    addon_name: Option<&str>,
    url: Option<&str>,
) -> BTreeMap<String, bool> {
    let text = strip_invisibles(raw_text);
    let tb = text.as_bytes();
    let mut out: BTreeMap<String, bool> = BTreeMap::new();
    let mut denied: HashSet<&'static str> = HashSet::new();
    let mark_uncached =
        |slug: &'static str, out: &mut BTreeMap<String, bool>, denied: &mut HashSet<&'static str>| {
            denied.insert(slug);
            out.insert(slug.to_string(), false);
        };

    // Fast single-pass scan of bracket tags `[RD+]`, `[RD download]`, `[RD] Jackettio`.
    if tb.contains(&b'[') {
        for (idx, _) in text.match_indices('[') {
            let after = &text[idx + 1..];
            let ab = after.as_bytes();
            let two_slug = if ab.len() >= 3 {
                let s2 = &ab[..2];
                if s2.eq_ignore_ascii_case(b"rd") {
                    Some("rd")
                } else if s2.eq_ignore_ascii_case(b"tb") {
                    Some("tb")
                } else if s2.eq_ignore_ascii_case(b"ad") {
                    Some("ad")
                } else if s2.eq_ignore_ascii_case(b"pm") {
                    Some("pm")
                } else if s2.eq_ignore_ascii_case(b"dl") {
                    Some("dl")
                } else {
                    None
                }
            } else {
                None
            };
            if let Some(slug) = two_slug {
                let rest = &after[2..];
                if rest.starts_with("+]") || rest.starts_with("\u{26A1}]") {
                    if !denied.contains(slug) {
                        out.insert(slug.to_string(), true);
                    }
                    continue;
                }
                if rest.starts_with("\u{2B07}]") || rest.starts_with("\u{23F3}]") {
                    mark_uncached(slug, &mut out, &mut denied);
                    continue;
                }
                let r_dl = if matches!(rest.as_bytes().first(), Some(b' ' | b'-' | b'\t')) {
                    &rest[1..]
                } else {
                    rest
                };
                if r_dl.len() >= 9
                    && r_dl.as_bytes()[..8].eq_ignore_ascii_case(b"download")
                    && r_dl.as_bytes()[8] == b']'
                {
                    mark_uncached(slug, &mut out, &mut denied);
                    continue;
                }
            }
            // Jackettio bare uncached: `[(RD|TB|AD|PM|DL|OC|ED|Putio)]\s+jackettio\b`
            if let Some(close) = after.find(']') {
                let tag = &after[..close];
                let slug_opt = match tag.len() {
                    2 => {
                        let b2 = tag.as_bytes();
                        if b2.eq_ignore_ascii_case(b"rd") { Some("rd") }
                        else if b2.eq_ignore_ascii_case(b"tb") { Some("tb") }
                        else if b2.eq_ignore_ascii_case(b"ad") { Some("ad") }
                        else if b2.eq_ignore_ascii_case(b"pm") { Some("pm") }
                        else if b2.eq_ignore_ascii_case(b"dl") { Some("dl") }
                        else { None }
                    }
                    _ => None,
                };
                if let Some(slug) = slug_opt {
                    let after_bracket = &after[close + 1..];
                    let trimmed = skip_ws(after_bracket);
                    if trimmed.len() != after_bracket.len()
                        && match_ci_word(trimmed, "jackettio").is_some()
                    {
                        mark_uncached(slug, &mut out, &mut denied);
                    }
                }
            }
        }
    }

    let mut has_template_uncached = false;
    let mut has_template_cached = false;
    let mut service_uncached_slug: Option<&'static str> = None;
    let mut service_cached_slug: Option<&'static str> = None;
    let mut sf_uncached_slug: Option<&'static str> = None;
    let mut sf_cached_slug: Option<&'static str> = None;

    // Check line starts for StreamFusion (`^⚡instant`, `^⬇️?download\n<service>`)
    let mut line_pos = 0usize;
    for line in text.split('\n') {
        let next_pos = line_pos + line.len() + 1;
        if line.starts_with('\u{26A1}') {
            let after_bolt = &line['\u{26A1}'.len_utf8()..];
            if after_bolt.len() >= 7 && after_bolt.as_bytes()[..7].eq_ignore_ascii_case(b"instant") {
                has_template_cached = true;
                if sf_cached_slug.is_none()
                    && after_bolt[7..].trim_matches(|c: char| c != '\n' && c.is_whitespace()).is_empty()
                    && next_pos < text.len()
                {
                    let next_line = text[next_pos..].split('\n').next().unwrap_or("").trim();
                    if !next_line.is_empty() {
                        sf_cached_slug = service_name_to_slug(next_line);
                    }
                }
            }
        } else if line.starts_with('\u{2B07}') {
            let after_down = &line['\u{2B07}'.len_utf8()..];
            if after_down.len() >= 8 && after_down.as_bytes()[..8].eq_ignore_ascii_case(b"download")
                && sf_uncached_slug.is_none()
                    && after_down[8..].trim_matches(|c: char| c != '\n' && c.is_whitespace()).is_empty()
                    && next_pos < text.len()
                {
                    let next_line = text[next_pos..].split('\n').next().unwrap_or("").trim();
                    if !next_line.is_empty() {
                        sf_uncached_slug = service_name_to_slug(next_line);
                    }
                }
        }
        line_pos = next_pos;
    }

    // Check `(Instant\b`
    if tb.contains(&b'(') {
        for (idx, _) in text.match_indices('(') {
            let after = &text[idx + 1..];
            if match_ci_word(after, "instant").is_some() {
                has_template_cached = true;
                break;
            }
        }
    }

    // Check `+` for MediaFusion cached (`\b<SERVICE>\s*+`)
    if tb.contains(&b'+') {
        for (idx, _) in text.match_indices('+') {
            if has_mediafusion_service_before(&text[..idx]) {
                has_template_cached = true;
                break;
            }
        }
    }

    // Scan multi-byte markers only if non-ASCII bytes are present (0xE2 or 0xF0).
    if tb.iter().any(|&b| b == 0xE2 || b == 0xF0) {
        for (idx, ch) in text.char_indices() {
            let after = &text[idx + ch.len_utf8()..];
            match ch {
                '\u{26A1}' => {
                    // ⚡
                    if service_cached_slug.is_none() {
                        service_cached_slug = match_service_after_emoji(after, true);
                    }
                    if !has_template_cached
                        && (match_ci_word(skip_ws(after), "ready").is_some()
                            || has_mediafusion_service_before(&text[..idx]))
                        {
                            has_template_cached = true;
                        }
                }
                '\u{2705}' => {
                    // ✅
                    if service_cached_slug.is_none() {
                        service_cached_slug = match_service_after_emoji(after, true);
                    }
                    if !has_template_cached && has_mediafusion_service_before(&text[..idx]) {
                        has_template_cached = true;
                    }
                }
                '\u{1F3AB}' => {
                    // 🎫
                    has_template_cached = true;
                }
                '\u{274C}' => {
                    // ❌
                    if service_uncached_slug.is_none() {
                        service_uncached_slug = match_service_after_emoji(after, false);
                    }
                    if !has_template_uncached {
                        let s = skip_ws(after);
                        let is_not_ready = s.len() >= 3
                            && s.as_bytes()[..3].eq_ignore_ascii_case(b"not")
                            && s.as_bytes().get(3).is_some_and(|c| c.is_ascii_whitespace())
                            && match_ci_word(skip_ws(&s[3..]), "ready").is_some();
                        if is_not_ready || has_mediafusion_service_before(&text[..idx]) {
                            has_template_uncached = true;
                        }
                    }
                }
                '\u{1F39F}' => {
                    // 🎟
                    has_template_uncached = true;
                }
                '\u{23F3}' | '\u{2B07}' | '\u{1F53B}' => {
                    // ⏳ ⬇ 🔻
                    if service_uncached_slug.is_none() {
                        service_uncached_slug = match_service_after_emoji(after, false);
                    }
                    if !has_template_uncached && has_mediafusion_service_before(&text[..idx]) {
                        has_template_uncached = true;
                    }
                }
                _ => {}
            }
        }
    }

    if let Some(slug) = sf_uncached_slug {
        mark_uncached(slug, &mut out, &mut denied);
    }
    if let Some(slug) = service_uncached_slug {
        mark_uncached(slug, &mut out, &mut denied);
    }

    if has_template_uncached {
        let slug = binge_group
            .and_then(comet_service_from)
            .or_else(|| mediafusion_abbrev_slug(&text))
            .or_else(|| addon_name_slug(addon_name));
        if let Some(slug) = slug {
            mark_uncached(slug, &mut out, &mut denied);
        }
    }

    if let Some(slug) = sf_cached_slug {
        if !denied.contains(slug) {
            out.insert(slug.to_string(), true);
        }
    }
    if let Some(slug) = service_cached_slug {
        if !denied.contains(slug) {
            out.insert(slug.to_string(), true);
        }
    }

    if has_template_cached {
        let slug = binge_group
            .and_then(comet_service_from)
            .or_else(|| mediafusion_abbrev_slug(&text))
            .or_else(|| addon_name_slug(addon_name));
        if let Some(slug) = slug {
            if !denied.contains(slug) && !out.get(slug).copied().unwrap_or(false) {
                out.insert(slug.to_string(), true);
            }
        }
    }

    if let (Some(url), Some(name)) = (url, addon_name) {
        if let Some(slug) = addon_name_slug(Some(name)) {
            if !denied.contains(slug) && !out.get(slug).copied().unwrap_or(false) {
                let ub = url.as_bytes();
                let is_http = (ub.len() >= 7 && ub[..7].eq_ignore_ascii_case(b"http://"))
                    || (ub.len() >= 8 && ub[..8].eq_ignore_ascii_case(b"https://"));
                if is_http && (url_looks_debrid(ub) || is_debrid_aware_addon(name)) {
                    out.insert(slug.to_string(), true);
                }
            }
        }
    }

    out
}

#[inline]
fn url_looks_debrid(ub: &[u8]) -> bool {
    contains_ascii_ci(ub, b"realdebrid")
        || contains_ascii_ci(ub, b"real-debrid")
        || contains_ascii_ci(ub, b"torbox")
        || contains_ascii_ci(ub, b"alldebrid")
        || contains_ascii_ci(ub, b"premiumize")
        || contains_ascii_ci(ub, b"debridlink")
        || contains_ascii_ci(ub, b"debrid-link")
        || contains_ascii_ci(ub, b"elfhosted")
}

fn mediafusion_abbrev_slug(text: &str) -> Option<&'static str> {
    if MF_TRB_RX.is_match(text) {
        return Some("tb");
    }
    if check_word_isolated(text, &MF_TB_RX) {
        return Some("tb");
    }
    if MF_RD_FULL_RX.is_match(text) {
        return Some("rd");
    }
    if check_word_isolated(text, &MF_RD_RX) {
        return Some("rd");
    }
    if MF_AD_FULL_RX.is_match(text) {
        return Some("ad");
    }
    if check_word_isolated(text, &MF_AD_RX) {
        return Some("ad");
    }
    if MF_PM_FULL_RX.is_match(text) {
        return Some("pm");
    }
    if check_word_isolated(text, &MF_PM_RX) {
        return Some("pm");
    }
    if MF_DL_FULL_RX.is_match(text) {
        return Some("dl");
    }
    if check_word_isolated(text, &MF_DL_RX) {
        return Some("dl");
    }
    None
}

fn check_word_isolated(text: &str, rx: &Regex) -> bool {
    for m in rx.find_iter(text) {
        let end = m.end();
        let next_char = text[end..].chars().next();
        let is_word = matches!(next_char, Some(c) if c.is_ascii_alphanumeric() || c == '_');
        if !is_word {
            return true;
        }
    }
    false
}

fn addon_name_slug(name: Option<&str>) -> Option<&'static str> {
    let name = name?;
    let nb = name.as_bytes();
    if contains_ascii_ci(nb, b"torbox") || contains_ascii_ci(nb, b"trb") {
        return Some("tb");
    }
    static A_RD_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)real[\s\-]?debrid|\brd\b").unwrap());
    static A_AD_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)all[\s\-]?debrid|\bad\b").unwrap());
    static A_PM_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i-u)premiumize|\bpm\b").unwrap());
    static A_DL_RX: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i-u)debrid[\s\-]?link|\bdl\b").unwrap());
    if contains_ascii_ci(nb, b"rd") && A_RD_RX.is_match(name) {
        return Some("rd");
    }
    if contains_ascii_ci(nb, b"real") && A_RD_RX.is_match(name) {
        return Some("rd");
    }
    if (contains_ascii_ci(nb, b"ad") || contains_ascii_ci(nb, b"all")) && A_AD_RX.is_match(name) {
        return Some("ad");
    }
    if (contains_ascii_ci(nb, b"pm") || contains_ascii_ci(nb, b"premiumize"))
        && A_PM_RX.is_match(name)
    {
        return Some("pm");
    }
    if (contains_ascii_ci(nb, b"dl") || contains_ascii_ci(nb, b"debrid"))
        && A_DL_RX.is_match(name)
    {
        return Some("dl");
    }
    None
}

fn is_debrid_aware_addon(name: &str) -> bool {
    let nb = name.as_bytes();
    contains_ascii_ci(nb, b"torrentio")
        || contains_ascii_ci(nb, b"comet")
        || contains_ascii_ci(nb, b"mediafusion")
        || contains_ascii_ci(nb, b"aiostreams")
        || contains_ascii_ci(nb, b"knightcrawler")
        || contains_ascii_ci(nb, b"jackettio")
        || contains_ascii_ci(nb, b"streamfusion")
        || contains_ascii_ci(nb, b"easynews")
}

fn comet_service_from(binge_group: &str) -> Option<&'static str> {
    if !binge_group.as_bytes().get(..6).is_some_and(|h| h.eq_ignore_ascii_case(b"comet|")) {
        return None;
    }
    let c = COMET_BINGE_RX.captures(binge_group)?;
    let raw = c.get(1)?.as_str();
    if raw.eq_ignore_ascii_case("rd")
        || raw.eq_ignore_ascii_case("realdebrid")
        || raw.eq_ignore_ascii_case("real-debrid")
    {
        Some("rd")
    } else if raw.eq_ignore_ascii_case("tb") || raw.eq_ignore_ascii_case("torbox") {
        Some("tb")
    } else if raw.eq_ignore_ascii_case("ad") || raw.eq_ignore_ascii_case("alldebrid") {
        Some("ad")
    } else if raw.eq_ignore_ascii_case("pm") || raw.eq_ignore_ascii_case("premiumize") {
        Some("pm")
    } else if raw.eq_ignore_ascii_case("dl")
        || raw.eq_ignore_ascii_case("debridlink")
        || raw.eq_ignore_ascii_case("debrid-link")
    {
        Some("dl")
    } else {
        None
    }
}

fn service_name_to_slug(s: &str) -> Option<&'static str> {
    let mut buf = [0u8; 24];
    let mut len = 0usize;
    for &b in s.as_bytes() {
        if b == b' ' || b == b'-' {
            continue;
        }
        if len >= buf.len() {
            return None;
        }
        buf[len] = b.to_ascii_lowercase();
        len += 1;
    }
    match &buf[..len] {
        b"realdebrid" | b"rd" => Some("rd"),
        b"torbox" | b"tb" => Some("tb"),
        b"alldebrid" | b"ad" => Some("ad"),
        b"premiumize" | b"pm" => Some("pm"),
        b"debridlink" | b"dl" => Some("dl"),
        _ => None,
    }
}

fn parse_edition(text: &str, ptt: &PttResult) -> Option<String> {
    if ptt.extended {
        return Some("EXTENDED".to_string());
    }
    if ptt.unrated {
        return Some("UNRATED".to_string());
    }
    if ptt.theatrical {
        return Some("THEATRICAL".to_string());
    }
    if ptt.uncut {
        return Some("UNCUT".to_string());
    }
    if ptt.remastered {
        return Some("REMASTERED".to_string());
    }
    if ptt.criterion {
        return Some("CRITERION".to_string());
    }
    if ptt.openmatte {
        return Some("OPEN MATTE".to_string());
    }
    let tb = text.as_bytes();
    if !contains_ascii_ci(tb, b"imax")
        && !contains_ascii_ci(tb, b"director")
        && !contains_ascii_ci(tb, b"restoration")
        && !contains_ascii_ci(tb, b"hybrid")
        && !contains_ascii_ci(tb, b"extended")
        && !contains_ascii_ci(tb, b"theatrical")
        && !contains_ascii_ci(tb, b"unrated")
        && !contains_ascii_ci(tb, b"uncut")
        && !contains_ascii_ci(tb, b"remaster")
        && !contains_ascii_ci(tb, b"criterion")
        && !contains_ascii_ci(tb, b"open")
    {
        return None;
    }
    let c = EDITION_RX.captures(text)?;
    let raw = c.get(1)?.as_str();
    let mut out = String::with_capacity(raw.len());
    let mut prev_space = false;
    for ch in raw.chars() {
        if ch == '.' || ch.is_whitespace() {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        } else {
            out.push(ch.to_ascii_uppercase());
            prev_space = false;
        }
    }
    Some(out)
}

fn parse_year_range(text: &str) -> Option<(u16, u16)> {
    let tb = text.as_bytes();
    if !tb.windows(4).any(|w| {
        w[0].is_ascii_digit()
            && (w[1] == b'-' || w[1] == b'.')
            && (w[2] == b'1' || w[2] == b'2')
            && w[3].is_ascii_digit()
    }) {
        return None;
    }
    let c = YEAR_RANGE_RX.captures(text)?;
    let a: u16 = c.get(1)?.as_str().parse().ok()?;
    let b: u16 = c.get(2)?.as_str().parse().ok()?;
    let diff = b as i32 - a as i32;
    if diff > 0 && diff < 30 {
        Some((a, b))
    } else {
        None
    }
}

fn parse_season_pack(text: &str, ptt: &PttResult) -> bool {
    if ptt.season.is_some() && ptt.episode.is_none() {
        for c in SEASON_PACK_RX.captures_iter(text) {
            let raw = c.get(1).unwrap().as_str();
            if raw.eq_ignore_ascii_case("complete")
                || (raw.len() >= 6 && raw.as_bytes()[..6].eq_ignore_ascii_case(b"season"))
            {
                return true;
            }
            if matches!(raw.as_bytes().first(), Some(b's' | b'S')) {
                let m = c.get(0).unwrap();
                let after = &text[m.end()..];
                if !matches!(after.as_bytes().first(), Some(b'e' | b'E')) {
                    return true;
                }
            }
        }
    }
    false
}

fn parse_disc(text: &str) -> Option<i32> {
    if !contains_ascii_ci(text.as_bytes(), b"disc") {
        return None;
    }
    let c = DISC_RX.captures(text)?;
    c.get(1)?.as_str().parse().ok()
}

fn parse_repack_iteration(text: &str, ptt: &PttResult) -> i32 {
    if contains_ascii_ci(text.as_bytes(), b"repack") {
        if let Some(c) = REPACK_RX.captures(text) {
            if let Some(m) = c.get(1) {
                return m.as_str().parse().unwrap_or(1);
            }
            return 1;
        }
    }
    if ptt.repack {
        1
    } else {
        0
    }
}

fn parse_anime_hash(text: &str) -> Option<String> {
    if !text.as_bytes().contains(&b'[') {
        return None;
    }
    let c = ANIME_HASH_RX.captures(text)?;
    Some(c.get(1)?.as_str().to_ascii_uppercase())
}

fn compute_scam_score(source: Source, resolution: Resolution, size: Option<u64>) -> i32 {
    let mut s = 0;
    let kib: u64 = 1024;
    let mib = kib * kib;
    let gib = mib * kib;
    if resolution == Resolution::UHD {
        if let Some(sz) = size {
            if sz < 5 * gib {
                s += 3;
            }
        }
    }
    if resolution == Resolution::P1080 {
        if let Some(sz) = size {
            if sz < 700 * mib {
                s += 3;
            }
        }
    }
    if resolution == Resolution::P720 {
        if let Some(sz) = size {
            if sz < 250 * mib {
                s += 3;
            }
        }
    }
    if resolution == Resolution::SD {
        if let Some(sz) = size {
            if sz < 250 * mib {
                s += 3;
            }
        }
    }
    if resolution == Resolution::SD && source == Source::Other {
        s += 2;
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn mk_stream(title: &str, addon_name: &str) -> Stream {
        Stream {
            title: Some(title.to_string()),
            addon_id: "test".to_string(),
            addon_name: addon_name.to_string(),
            ..Default::default()
        }
    }

    #[test]
    fn edition_markers_accept_unicode_titles() {
        let parse = |tag: &str| parse_stream(mk_stream(&format!("Été.2024.{tag}1080p.mkv"), "test"));
        assert!(!parse("").proper);
        assert_eq!(parse("UNCUT.").edition.as_deref(), Some("UNCUT"));
        assert!(parse("PROPER.").proper);
        assert!(parse("REAL.PROPER.").proper);
        assert!(!parse("IMPROPER.").proper);
    }

    #[test]
    fn parses_torrentio_1080p_webdl() {
        let s = mk_stream(
            "The.Matrix.1999.1080p.WEB-DL.DDP5.1.H.264-FLUX\n👤 25 💾 2.5 GB ⚡ Real-Debrid",
            "Torrentio",
        );
        let p = parse_stream(s);
        assert_eq!(p.resolution, Resolution::P1080);
        assert_eq!(p.codec, Codec::Avc);
        assert_eq!(p.source, Source::WebDl);
        assert_eq!(p.year, Some(1999));
        assert_eq!(p.audio.codec, AudioCodec::DdPlus);
        assert_eq!(p.audio.channels, 6);
        assert_eq!(p.release_group.as_deref(), Some("FLUX"));
        assert_eq!(p.release_group_normalized.as_deref(), Some("FLUX"));
        assert!(p.size.is_some());
        assert!(p.size.unwrap() > 2_000_000_000);
        assert_eq!(p.seeders, Some(25));
        assert!(p.cached.get("rd").copied().unwrap_or(false));
    }

    #[test]
    fn parses_yts_1080p_x265() {
        let s = mk_stream(
            "The.Dark.Knight.2008.1080p.BluRay.x265-YTS",
            "YTS",
        );
        let p = parse_stream(s);
        assert_eq!(p.resolution, Resolution::P1080);
        assert_eq!(p.codec, Codec::Hevc);
        assert_eq!(p.source, Source::BluRay);
        assert_eq!(p.year, Some(2008));
    }

    #[test]
    fn parses_cam_release_lowest_quality() {
        let s = mk_stream(
            "Some.Movie.2024.HDCAM.x264-NEW\n💾 1.2 GB",
            "Torrentio",
        );
        let p = parse_stream(s);
        assert_eq!(p.source, Source::CAM);
        assert_eq!(p.year, Some(2024));
    }

    #[test]
    fn parses_4k_dv_hdr10() {
        let s = mk_stream(
            "Dune.Part.Two.2024.2160p.UHD.BluRay.REMUX.DV.HDR10.HEVC.TrueHD.7.1.Atmos-FraMeSToR\n💾 80.5 GB",
            "Torrentio",
        );
        let p = parse_stream(s);
        assert_eq!(p.resolution, Resolution::UHD);
        assert_eq!(p.codec, Codec::Hevc);
        assert_eq!(p.source, Source::REMUX);
        assert_eq!(p.hdr_format, Some(HdrFormat::DvHdr10));
        assert!(p.remux);
        assert_eq!(p.audio.codec, AudioCodec::Atmos);
        assert_eq!(p.audio.channels, 8);
        assert_eq!(p.year, Some(2024));
        assert_eq!(p.release_group.as_deref(), Some("FraMeSToR"));
        assert_eq!(p.release_group_normalized.as_deref(), Some("FRAMESTOR"));
        assert!(is_trusted_group(p.release_group_normalized.as_deref()));
    }

    #[test]
    fn detects_season_pack() {
        let s = mk_stream(
            "Breaking.Bad.S01.Complete.1080p.BluRay.x264-DEMAND",
            "Torrentio",
        );
        let p = parse_stream(s);
        assert_eq!(p.season, Some(1));
        assert_eq!(p.episode, None);
        assert!(p.season_pack);
        assert_eq!(p.resolution, Resolution::P1080);
    }

    #[test]
    fn detects_episode_with_title() {
        let s = mk_stream(
            "The.Office.S03E10.A.Benihana.Christmas.720p.WEB-DL.x264.mkv",
            "Torrentio",
        );
        let p = parse_stream(s);
        assert_eq!(p.season, Some(3));
        assert_eq!(p.episode, Some(10));
        assert_eq!(p.resolution, Resolution::P720);
        assert!(p.episode_title.is_some());
        assert!(p.episode_title.unwrap().to_lowercase().contains("benihana"));
        assert_eq!(p.container, Some(Container::Mkv));
    }

    #[test]
    fn empty_stream_falls_back_to_defaults() {
        let s = Stream {
            addon_id: "x".into(),
            addon_name: "x".into(),
            ..Default::default()
        };
        let p = parse_stream(s);
        assert_eq!(p.resolution, Resolution::SD);
        assert_eq!(p.codec, Codec::Other);
        assert_eq!(p.source, Source::Other);
    }

    #[test]
    fn behavior_hints_video_size_used() {
        let mut s = mk_stream("Movie.2020.1080p.WEB-DL.x264", "Torrentio");
        s.behavior_hints = Some(json!({ "videoSize": 5_000_000_000_u64 }));
        let p = parse_stream(s);
        assert_eq!(p.size, Some(5_000_000_000));
    }
}

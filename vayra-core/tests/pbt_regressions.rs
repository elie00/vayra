//! Deterministic zero-dependency Property-Based Tests for `vayra-core`.
//! Covers historical regression classes across stream parsing, trust filtering,
//! corpus statistics, scoring, and ranking.

use serde_json::json;
use std::collections::{BTreeMap, HashSet};
use vayra_core::parser::{is_trusted_group, parse_stream};
use vayra_core::scoring::{compute_corpus_stats, rank_and_pick, score_stream};
use vayra_core::trust::apply_trust;
use vayra_core::*;

const DEFAULT_SEED: u64 = 0x5641_5952_434F_5245; // "VAYRCORE"
const TRIALS: usize = 150;

struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Self {
        Self(if seed == 0 { 0x9e37_79b9_7f4a_7c15 } else { seed })
    }

    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    fn gen_range(&mut self, lo: usize, hi: usize) -> usize {
        if lo >= hi {
            return lo;
        }
        lo + (self.next_u64() as usize) % (hi - lo)
    }

    fn gen_bool(&mut self) -> bool {
        (self.next_u64() & 1) == 1
    }

    fn pick<'a, T>(&mut self, items: &'a [T]) -> &'a T {
        let idx = self.gen_range(0, items.len());
        &items[idx]
    }

    fn unicode_noise(&mut self, max_len: usize) -> String {
        const POOL: &[&str] = &[
            "a", "B", "0", "9", ".", "-", "_", " ", "[", "]", "(", ")",
            "é", "è", "à", "ç", "أ", "ب", "ت", "字", "幕", "🎬", "🔥",
            "\u{200B}", "\u{200C}", "\u{200D}", "\u{FEFF}", "\u{202E}", "\u{0301}",
        ];
        let len = self.gen_range(0, max_len + 1);
        let mut s = String::new();
        for _ in 0..len {
            let part = *self.pick(POOL);
            s.push_str(part);
        }
        s
    }

    fn ascii_token(&mut self, min_len: usize, max_len: usize) -> String {
        const CHARS: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-";
        let len = self.gen_range(min_len, max_len + 1);
        let mut s = String::with_capacity(len);
        for _ in 0..len {
            let ch = CHARS[self.gen_range(0, CHARS.len())] as char;
            s.push(ch);
        }
        s
    }
}

fn gen_raw_stream(rng: &mut Rng) -> Stream {
    let titles = [
        "Inception.2010.2160p.UHD.BluRay.REMUX.HDR10.DV.TrueHD.7.1.Atmos-FLUX.mkv",
        "Dune.Part.Two.2024.1080p.WEB-DL.DDP5.1.H.265-NTb.mkv",
        "Oppenheimer.2023.1080p.HDCAM.x264-GROUP.mp4",
        "Show.Name.S02E05.720p.HDTV.x264-SYNCOPY.mkv",
        "Anime.S01.Complete.1080p.BluRay.x265-SubsPlease",
        "",
    ];
    let title = if rng.gen_bool() {
        rng.pick(&titles).to_string()
    } else {
        rng.unicode_noise(36)
    };
    let video_size: serde_json::Value = match rng.gen_range(0, 4) {
        0 => json!(rng.gen_range(1, 50_000_000_000)),
        1 => json!(-100),
        2 => json!("not-a-number"),
        _ => json!(null),
    };
    Stream {
        name: Some(rng.unicode_noise(20)),
        title: Some(title),
        description: Some(rng.unicode_noise(28)),
        info_hash: if rng.gen_bool() {
            Some("0123456789abcdef0123456789abcdef01234567".to_string())
        } else {
            None
        },
        file_idx: if rng.gen_bool() { Some(rng.gen_range(0, 12) as i64) } else { None },
        url: if rng.gen_bool() {
            Some("https://cdn.example.com/stream.mkv".to_string())
        } else {
            None
        },
        behavior_hints: Some(json!({
            "filename": rng.unicode_noise(24),
            "videoSize": video_size,
        })),
        addon_id: rng.ascii_token(2, 10),
        addon_name: rng.pick(&["Torrentio", "Comet", "MediaFusion", "TorBox", "Custom"]).to_string(),
        addon_priority: Some(rng.gen_range(0, 10) as u32),
        addon_return_idx: Some(rng.gen_range(0, 40) as u32),
        ..Default::default()
    }
}

fn gen_parsed_stream(rng: &mut Rng) -> ParsedStream {
    let resolutions = [
        Resolution::UHD,
        Resolution::P1080,
        Resolution::P720,
        Resolution::P480,
        Resolution::SD,
    ];
    let sources = [
        Source::BluRay,
        Source::REMUX,
        Source::WebDl,
        Source::WEBRip,
        Source::HDTV,
        Source::CAM,
        Source::TS,
        Source::HDTS,
        Source::TC,
        Source::SCR,
        Source::Other,
    ];
    let hdrs = [
        None,
        Some(HdrFormat::Hdr10),
        Some(HdrFormat::Dv),
        Some(HdrFormat::DvHdr10),
    ];
    let res = *rng.pick(&resolutions);
    let src = *rng.pick(&sources);
    let hdr = *rng.pick(&hdrs);
    let mut cached = BTreeMap::new();
    cached.insert("rd".to_string(), rng.gen_bool());
    cached.insert("tb".to_string(), rng.gen_bool());
    let has_url = rng.gen_bool();
    let has_hash = rng.gen_bool() || !has_url;
    let size = match rng.gen_range(0, 5) {
        0 => None,
        1 => Some(rng.gen_range(100_000_000, 35_000_000_000) as u64),
        2 => Some(rng.gen_range(1_000_000_000, 15_000_000_000) as u64),
        3 => Some(rng.gen_range(1, 5_000_000) as u64),
        _ => Some(u64::MAX / 4),
    };
    let groups = [None, Some("flux"), Some("ntb"), Some("framestor"), Some("rand")];
    let grp = rng.pick(&groups).map(|g| g.to_string());

    ParsedStream {
        stream: Stream {
            addon_id: rng.ascii_token(2, 8),
            addon_name: rng.pick(&["Torrentio", "Comet", "MediaFusion", "Unknown"]).to_string(),
            title: Some("Sample Movie 2024 1080p WEB-DL".to_string()),
            url: if has_url {
                Some("https://cdn.example.com/video.mkv".to_string())
            } else {
                None
            },
            info_hash: if has_hash {
                Some(rng.ascii_token(40, 40))
            } else {
                None
            },
            addon_priority: Some(rng.gen_range(0, 8) as u32),
            addon_return_idx: Some(rng.gen_range(0, 40) as u32),
            ..Default::default()
        },
        parsed_title: "Sample Movie".to_string(),
        episode_title: None,
        resolution: res,
        hdr_format: hdr,
        codec: Codec::Hevc,
        source: src,
        audio: AudioInfo {
            codec: *rng.pick(&[AudioCodec::Atmos, AudioCodec::Dts, AudioCodec::DdPlus, AudioCodec::Aac]),
            channels: 6,
            bit_depth: None,
        },
        audio_languages: vec![rng.pick(&["en", "fr", "ja", "es"]).to_string()],
        size,
        seeders: if rng.gen_bool() { Some(rng.gen_range(0, 500) as u32) } else { None },
        cached,
        in_library: BTreeMap::new(),
        container: Some(Container::Mkv),
        release_group: grp.clone(),
        release_group_normalized: grp,
        remux: matches!(src, Source::REMUX),
        edition: None,
        year: if rng.gen_bool() { Some(rng.gen_range(1970, 2027) as u16) } else { None },
        year_range: None,
        season: if rng.gen_bool() { Some(rng.gen_range(1, 8) as i32) } else { None },
        episode: if rng.gen_bool() { Some(rng.gen_range(1, 24) as i32) } else { None },
        season_pack: rng.gen_bool(),
        disc_index: None,
        repack_iteration: 0,
        proper: false,
        hardcoded: false,
        anime_hash: None,
        scam_score: rng.gen_range(0, 100) as i32,
    }
}

#[test]
fn pbt_core_01_parse_stream_never_panics_and_preserves_identity() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 1);
    for trial in 0..TRIALS {
        let raw = gen_raw_stream(&mut rng);
        let parsed = parse_stream(raw.clone());
        assert_eq!(parsed.stream.addon_id, raw.addon_id, "trial {trial}");
        assert_eq!(parsed.stream.addon_name, raw.addon_name, "trial {trial}");
        assert_eq!(parsed.stream.url, raw.url, "trial {trial}");
        assert_eq!(parsed.stream.info_hash, raw.info_hash, "trial {trial}");
        assert_eq!(parsed.stream.file_idx, raw.file_idx, "trial {trial}");
    }
}

#[test]
fn pbt_core_02_parse_stream_size_units_monotonic_and_ignores_negative_video_size() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 2);
    for trial in 0..TRIALS {
        let gb = rng.gen_range(1, 50);
        let s_kb = parse_stream(Stream {
            addon_id: "t".into(),
            addon_name: "Torrentio".into(),
            title: Some(format!("Film 1080p 💾 {gb} KB")),
            ..Default::default()
        });
        let s_mb = parse_stream(Stream {
            addon_id: "t".into(),
            addon_name: "Torrentio".into(),
            title: Some(format!("Film 1080p 💾 {gb} MB")),
            ..Default::default()
        });
        let s_gb = parse_stream(Stream {
            addon_id: "t".into(),
            addon_name: "Torrentio".into(),
            title: Some(format!("Film 1080p 💾 {gb} GB")),
            ..Default::default()
        });
        assert!(s_gb.size > s_mb.size && s_mb.size > s_kb.size, "trial {trial}");

        let neg = parse_stream(Stream {
            addon_id: "t".into(),
            addon_name: "Torrentio".into(),
            title: Some("Film 1080p".into()),
            behavior_hints: Some(json!({ "videoSize": -(gb as i64) })),
            ..Default::default()
        });
        assert!(neg.size.is_none(), "trial {trial} negative videoSize must be ignored");
    }
}

#[test]
fn pbt_core_03_apply_trust_partition_and_disabled_bypass() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 3);
    for trial in 0..TRIALS {
        let n = rng.gen_range(0, 15);
        let streams: Vec<ParsedStream> = (0..n).map(|_| gen_parsed_stream(&mut rng)).collect();
        let res = apply_trust(
            streams.clone(),
            &TrustOptions {
                kind: Some("movie".into()),
                strict: true,
                ..Default::default()
            },
        );
        assert_eq!(res.keep.len() + res.rejected.len(), streams.len(), "trial {trial}");

        let bypassed = apply_trust(
            streams.clone(),
            &TrustOptions {
                disabled: true,
                strict: true,
                ..Default::default()
            },
        );
        assert_eq!(bypassed.keep.len(), streams.len(), "trial {trial}");
        assert!(bypassed.rejected.is_empty(), "trial {trial}");
    }
}

#[test]
fn pbt_core_04_apply_trust_always_rejects_no_source_bad_ext_uncached_emoji_and_stubs() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 4);
    let bad_exts = [".exe", ".zip", ".rar", ".lnk", ".scr", ".bat", ".iso", ".img"];
    let emojis = ["⬇", "⏳", "⌛", "⏬", "🔽", "📥", "☁"];

    for trial in 0..TRIALS {
        let mut no_src = gen_parsed_stream(&mut rng);
        no_src.stream.url = None;
        no_src.stream.info_hash = None;
        no_src.stream.yt_id = None;
        no_src.stream.external_url = None;
        no_src.stream.extra.remove("nzbUrl");
        let r = apply_trust(vec![no_src], &TrustOptions::default());
        assert_eq!(r.rejected[0].reason, "no-playable-source", "trial {trial}");

        let mut bad_ext = gen_parsed_stream(&mut rng);
        bad_ext.stream.url = Some("https://cdn.example.com/a".into());
        bad_ext.stream.behavior_hints = Some(json!({ "filename": format!("payload{}", rng.pick(&bad_exts)) }));
        let r2 = apply_trust(vec![bad_ext], &TrustOptions::default());
        assert!(r2.rejected[0].reason.starts_with("suspicious-extension:"), "trial {trial}");

        let mut uncached = gen_parsed_stream(&mut rng);
        uncached.stream.url = Some("https://cdn.example.com/m.mkv".into());
        uncached.stream.behavior_hints = None;
        uncached.stream.title = Some(format!("{} Movie 1080p WEB-DL", rng.pick(&emojis)));
        let r3 = apply_trust(vec![uncached], &TrustOptions::default());
        assert_eq!(r3.rejected[0].reason, "addon-uncached-emoji", "trial {trial}");

        let mut stub = gen_parsed_stream(&mut rng);
        stub.stream.url = Some("https://cdn.example.com/m.mkv".into());
        stub.stream.title = Some("Clean Movie 1080p WEB-DL".into());
        stub.stream.behavior_hints = None;
        stub.size = Some(rng.gen_range(0, 5 * 1024 * 1024) as u64);
        let r4 = apply_trust(vec![stub], &TrustOptions::default());
        assert_eq!(r4.rejected[0].reason, "size-stub", "trial {trial}");
    }
}

#[test]
fn pbt_core_05_apply_trust_enforces_season_pack_flag_and_movie_isolation() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 5);
    for trial in 0..TRIALS {
        let allow = rng.gen_bool();
        let mut pack = gen_parsed_stream(&mut rng);
        pack.stream.url = None;
        pack.stream.info_hash = Some("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".into());
        pack.stream.file_idx = None;
        pack.stream.title = Some("Show S01 Complete 1080p WEB-DL".into());
        pack.stream.behavior_hints = None;
        pack.parsed_title = "Show".into();
        pack.resolution = Resolution::P1080;
        pack.source = Source::WebDl;
        pack.size = Some(8 * 1024 * 1024 * 1024);
        pack.season = Some(1);
        pack.episode = None;
        pack.season_pack = true;
        pack.scam_score = 0;

        let res_series = apply_trust(
            vec![pack.clone()],
            &TrustOptions {
                kind: Some("series".into()),
                expected_season: Some(1),
                expected_episode: Some(3),
                allow_season_packs: allow,
                strict: true,
                ..Default::default()
            },
        );
        if allow {
            assert_eq!(res_series.keep.len(), 1, "trial {trial}");
        } else {
            assert_eq!(res_series.rejected[0].reason, "season-pack-no-file-idx", "trial {trial}");
        }

        let res_movie = apply_trust(
            vec![pack],
            &TrustOptions {
                kind: Some("movie".into()),
                is_anime: false,
                strict: true,
                ..Default::default()
            },
        );
        assert_eq!(res_movie.rejected[0].reason, "series-result-for-movie", "trial {trial}");
    }
}

#[test]
fn pbt_core_06_apply_trust_require_preferred_language_filters_non_matching_and_allows_anime_ja() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 6);
    for trial in 0..TRIALS {
        let mut s = gen_parsed_stream(&mut rng);
        s.stream.url = Some("https://cdn.example.com/ep.mkv".into());
        s.stream.title = Some("Anime S01E01 1080p WEB-DL".into());
        s.stream.behavior_hints = None;
        s.parsed_title = "Anime".into();
        s.resolution = Resolution::P1080;
        s.source = Source::WebDl;
        s.size = Some(1_000_000_000);
        s.season = Some(1);
        s.episode = Some(1);
        s.season_pack = false;
        s.scam_score = 0;
        s.audio_languages = vec!["ja".into()];

        let keep_anime = apply_trust(
            vec![s.clone()],
            &TrustOptions {
                kind: Some("series".into()),
                is_anime: true,
                preferred_languages: vec!["en".into()],
                require_preferred_language: true,
                strict: false,
                ..Default::default()
            },
        );
        assert_eq!(keep_anime.keep.len(), 1, "trial {trial} anime ja should pass");

        let drop_non_anime = apply_trust(
            vec![s],
            &TrustOptions {
                kind: Some("series".into()),
                is_anime: false,
                preferred_languages: vec!["en".into()],
                require_preferred_language: true,
                strict: false,
                ..Default::default()
            },
        );
        assert_eq!(drop_non_anime.keep.len(), 0, "trial {trial} non-anime ja should drop");
    }
}

#[test]
fn pbt_core_07_compute_corpus_stats_safe_on_empty_single_and_extreme_sizes() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 7);
    let empty_stats = compute_corpus_stats(&[], &ScoreOptions::default());
    assert!(empty_stats.median_size.is_none());
    assert!(empty_stats.trusted_tracked_fraction.is_finite());

    for trial in 0..TRIALS {
        let n = rng.gen_range(1, 14);
        let streams: Vec<ParsedStream> = (0..n).map(|_| gen_parsed_stream(&mut rng)).collect();
        let stats = compute_corpus_stats(
            &streams,
            &ScoreOptions {
                release_date: Some("2024-06-01".into()),
                ..Default::default()
            },
        );
        assert!(stats.trusted_tracked_fraction.is_finite(), "trial {trial}");
        assert!(stats.theater_capture_fraction.is_finite(), "trial {trial}");
        assert!(stats.webish_fraction.is_finite(), "trial {trial}");
        if let (Some(med), Some(p90)) = (stats.median_size, stats.p90_size) {
            assert!(p90 >= med, "trial {trial}");
        }
        if let (Some(p10), Some(p90)) = (stats.p10_seeders, stats.p90_seeders) {
            assert!(p90 >= p10, "trial {trial}");
        }
    }
}

#[test]
fn pbt_core_08_score_stream_always_finite_and_matches_reason_delta_sum() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 8);
    for trial in 0..TRIALS {
        let n = rng.gen_range(1, 10);
        let streams: Vec<ParsedStream> = (0..n).map(|_| gen_parsed_stream(&mut rng)).collect();
        let opts = ScoreOptions {
            active_debrids: vec!["rd".into()],
            preferred_languages: vec!["en".into()],
            bandwidth_mbps: Some(50.0),
            runtime_minutes: Some(120),
            release_date: Some("2024-06-01".into()),
            media_kind: Some("movie".into()),
            ..Default::default()
        };
        let corpus = compute_corpus_stats(&streams, &opts);
        for s in streams {
            let scored = score_stream(s, &opts, &corpus);
            assert!(scored.score.is_finite(), "trial {trial} non-finite score");
            let sum: f64 = scored.reasons.iter().map(|r| r.delta).sum();
            assert!((scored.score - sum).abs() < 1e-6, "trial {trial} score != sum(reasons)");
        }
    }
}

#[test]
fn pbt_core_09_score_stream_penalizes_scam_and_cam_below_webdl() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 9);
    for trial in 0..TRIALS {
        let mut clean = gen_parsed_stream(&mut rng);
        clean.stream.title = Some("Clean.Movie.2022.1080p.WEB-DL.mkv".into());
        clean.stream.behavior_hints = None;
        clean.resolution = Resolution::P1080;
        clean.source = Source::WebDl;
        clean.size = Some(4 * 1024 * 1024 * 1024);
        clean.year = Some(2022);
        clean.scam_score = 0;

        let mut scam = clean.clone();
        scam.scam_score = rng.gen_range(1, 200) as i32;

        let mut cam = clean.clone();
        cam.source = Source::CAM;

        let opts = ScoreOptions {
            active_debrids: vec!["rd".into()],
            ..Default::default()
        };
        let corpus = compute_corpus_stats(&[clean.clone()], &opts);
        let sc_clean = score_stream(clean, &opts, &corpus).score;
        let sc_scam = score_stream(scam, &opts, &corpus).score;
        let sc_cam = score_stream(cam, &opts, &corpus).score;

        assert!(sc_clean > sc_scam, "trial {trial}");
        assert!(sc_clean > sc_cam, "trial {trial}");
    }
}

#[test]
fn pbt_core_10_rank_and_pick_total_ordering_and_permutation_invariance_on_distinct_scores() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 10);
    for trial in 0..TRIALS {
        let n = rng.gen_range(2, 12);
        let opts = ScoreOptions {
            active_debrids: vec!["rd".into()],
            ..Default::default()
        };
        let mut scored: Vec<ScoredStream> = (0..n)
            .map(|i| {
                let s = gen_parsed_stream(&mut rng);
                let mut sc = score_stream(s, &opts, &compute_corpus_stats(&[], &opts));
                // Ensure distinct deterministic scores for permutation test
                sc.score = sc.score.round() + (i as f64) * 0.0137;
                sc
            })
            .collect();

        let is_cached = |s: &ScoredStream| -> bool {
            s.parsed.stream.url.is_some()
                || opts
                    .active_debrids
                    .iter()
                    .any(|d| s.parsed.cached.get(d).copied().unwrap_or(false))
        };

        let picker1 = rank_and_pick(scored.clone(), &opts.active_debrids, false);
        for w in picker1.all.windows(2) {
            let c0 = is_cached(&w[0]);
            let c1 = is_cached(&w[1]);
            assert!(
                c0 & !c1 || (c0 == c1 && w[0].score >= w[1].score),
                "trial {trial} not sorted (cached DESC, score DESC)"
            );
        }

        // Reverse and verify identical ranking order
        scored.reverse();
        let picker2 = rank_and_pick(scored, &opts.active_debrids, false);
        let ids1: Vec<_> = picker1.all.iter().map(|s| s.score).collect();
        let ids2: Vec<_> = picker2.all.iter().map(|s| s.score).collect();
        assert_eq!(ids1, ids2, "trial {trial} order depended on input permutation");
    }
}

#[test]
fn pbt_core_11_rank_and_pick_prefers_clean_cached_over_theater_or_uncached() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 11);
    for trial in 0..TRIALS {
        let n = rng.gen_range(2, 10);
        let opts = ScoreOptions {
            active_debrids: vec!["rd".into()],
            ..Default::default()
        };
        let mut scored: Vec<ScoredStream> = (0..n)
            .map(|_| score_stream(gen_parsed_stream(&mut rng), &opts, &compute_corpus_stats(&[], &opts)))
            .collect();

        let mut clean_cached = gen_parsed_stream(&mut rng);
        clean_cached.stream.url = Some("https://cdn.example.com/clean.mkv".into());
        clean_cached.source = Source::WebDl;
        clean_cached.resolution = Resolution::P1080;
        clean_cached.cached.insert("rd".into(), true);
        clean_cached.scam_score = 0;
        scored.push(score_stream(clean_cached, &opts, &compute_corpus_stats(&[], &opts)));

        let picker = rank_and_pick(scored, &opts.active_debrids, false);
        let primary = picker.primary.expect("clean cached stream must yield primary");
        assert!(
            !matches!(
                primary.parsed.source,
                Source::CAM | Source::TS | Source::HDTS | Source::TC | Source::SCR
            ),
            "trial {trial}: theater source picked over clean cached"
        );
    }
}

#[test]
fn pbt_core_12_rank_and_pick_respects_addon_order_when_flag_is_set() {
    let mut rng = Rng::new(DEFAULT_SEED ^ 12);
    for trial in 0..TRIALS {
        let n = rng.gen_range(2, 10);
        let mut scored: Vec<ScoredStream> = (0..n)
            .map(|i| {
                let mut s = gen_parsed_stream(&mut rng);
                s.stream.addon_priority = Some((n - i) as u32);
                s.stream.addon_return_idx = Some(i as u32);
                score_stream(s, &ScoreOptions::default(), &compute_corpus_stats(&[], &ScoreOptions::default()))
            })
            .collect();
        // Shuffle slightly by rotating
        scored.rotate_left(1);
        let picker = rank_and_pick(scored, &[], true);
        let is_cached = |s: &ScoredStream| s.parsed.stream.url.is_some();
        for w in picker.all.windows(2) {
            let c0 = is_cached(&w[0]);
            let c1 = is_cached(&w[1]);
            let p0 = w[0].parsed.stream.addon_priority.unwrap_or(u32::MAX);
            let p1 = w[1].parsed.stream.addon_priority.unwrap_or(u32::MAX);
            let r0 = w[0].parsed.stream.addon_return_idx.unwrap_or(u32::MAX);
            let r1 = w[1].parsed.stream.addon_return_idx.unwrap_or(u32::MAX);
            assert!(
                c0 & !c1 || (c0 == c1 && (p0 < p1 || (p0 == p1 && r0 <= r1))),
                "trial {trial}: addon order violated ({c0},{p0},{r0}) before ({c1},{p1},{r1})"
            );
        }
    }
}

#[test]
fn pbt_core_13_is_trusted_group_case_and_symbol_insensitive() {
    let known = ["FLUX", "NTb", "FraMeSToR", "RARBG", "QxR", "SubsPlease"];
    let mut rng = Rng::new(DEFAULT_SEED ^ 13);
    for trial in 0..TRIALS {
        let g = rng.pick(&known);
        let norm: String = g.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_uppercase();
        assert!(is_trusted_group(Some(&norm)), "trial {trial} group={norm}");
        let noise = format!("UNKNOWN{}", rng.ascii_token(4, 10).to_uppercase());
        let known_set: HashSet<&str> = ["FLUX", "NTB", "FRAMESTOR", "RARBG", "QXR", "SUBSPLEASE"].into_iter().collect();
        if !known_set.contains(noise.as_str()) {
            assert!(!is_trusted_group(Some(&noise)), "trial {trial}");
        }
    }
}

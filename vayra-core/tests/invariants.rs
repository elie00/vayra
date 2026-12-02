use std::collections::BTreeMap;
use vayra_core::scoring::{rank_and_pick, score_stream, CorpusStats};
use vayra_core::trust::apply_trust;
use vayra_core::{
    AudioInfo, Codec, ParsedStream, Resolution, ScoreOptions, ScoredStream, Source, Stream, Tier,
    TrustOptions,
};

fn mk_parsed(addon_id: &str, size: Option<u64>, scam_score: i32) -> ParsedStream {
    ParsedStream {
        stream: Stream {
            addon_id: addon_id.to_string(),
            addon_name: addon_id.to_string(),
            info_hash: Some("a".repeat(40)),
            ..Default::default()
        },
        parsed_title: "Sample Film".to_string(),
        episode_title: None,
        resolution: Resolution::P1080,
        hdr_format: None,
        codec: Codec::Other,
        source: Source::WebDl,
        audio: AudioInfo::default(),
        audio_languages: Vec::new(),
        size,
        seeders: Some(50),
        cached: BTreeMap::new(),
        in_library: BTreeMap::new(),
        container: None,
        release_group: None,
        release_group_normalized: None,
        remux: false,
        edition: None,
        year: Some(2020),
        year_range: None,
        season: None,
        episode: None,
        season_pack: false,
        disc_index: None,
        repack_iteration: 0,
        proper: false,
        hardcoded: false,
        anime_hash: None,
        scam_score,
    }
}

#[test]
fn inv01_rust_comparator_handles_nan_and_infinity_as_strict_total_order() {
    let values = [f64::NAN, f64::NEG_INFINITY, -10.0, -0.0, 0.0, 10.0, f64::INFINITY];
    let scored: Vec<ScoredStream> = values
        .iter()
        .enumerate()
        .map(|(i, &sc)| ScoredStream {
            parsed: mk_parsed(&format!("s{i}"), None, 0),
            score: sc,
            reasons: Vec::new(),
            tier: Tier::P1080,
        })
        .collect();

    // Must not panic across any permutation / respect_addon_order mode
    let r1 = rank_and_pick(scored.clone(), &[], false);
    assert_eq!(r1.all.len(), values.len());
    // total_cmp orders NaN > +Inf > finite > 0 > -Inf, so descending puts +NaN/+Inf first
    for pair in r1.all.windows(2) {
        assert!(pair[0].score.total_cmp(&pair[1].score) != std::cmp::Ordering::Less);
    }

    let r2 = rank_and_pick(scored, &[], true);
    assert_eq!(r2.all.len(), values.len());
}

#[test]
fn inv04_malware_extension_always_rejected_regardless_of_bonuses() {
    let mut s = mk_parsed("preferred-addon", Some(8 * 1024 * 1024 * 1024), 0);
    s.resolution = Resolution::UHD;
    s.cached.insert("rd".into(), true);
    s.stream.behavior_hints = Some(serde_json::json!({ "filename": "Movie.2025.2160p.exe" }));

    let opts = TrustOptions {
        strict: true,
        kind: Some("movie".into()),
        ..Default::default()
    };
    let res = apply_trust(vec![s], &opts);
    assert!(res.keep.is_empty());
    assert_eq!(res.rejected[0].reason, "suspicious-extension:.exe");
}

#[test]
fn inv05_z3_counterexample_older_catalog_bypasses_scam_score_dominance() {
    // Reproduces Z3 model from formal/invariants/trust-scam-dominance-bypass.smt2:
    // scam_score = 5, older_catalog = true (expected_year = 2018), allow_cam = false,
    // is_cached = true, is_4k = true, prefer_addon_id = true.
    let mut scam = mk_parsed("prefer-addon", None, 5);
    scam.resolution = Resolution::UHD;
    scam.cached.insert("rd".into(), true);

    let mut clean_720p = mk_parsed("other-addon", Some(2 * 1024 * 1024 * 1024), 0);
    clean_720p.resolution = Resolution::P720;
    clean_720p.cached.insert("rd".into(), true);

    let trust_opts = TrustOptions {
        strict: true,
        expected_year: Some(2018), // older_catalog = true (> 2 years old)
        allow_cam: false,
        ..Default::default()
    };
    let trust_res = apply_trust(vec![scam.clone(), clean_720p.clone()], &trust_opts);

    // Current behavior (Wave 2 bug): trust.rs:435 skips `scam_score >= 5` when older_catalog == true!
    assert_eq!(trust_res.keep.len(), 2);

    let score_opts = ScoreOptions {
        active_debrids: vec!["rd".into()],
        prefer_addon_id: Some("prefer-addon".into()),
        ..Default::default()
    };
    let corpus = CorpusStats::default();
    let scored_scam = score_stream(scam, &score_opts, &corpus);
    let scored_clean = score_stream(clean_720p, &score_opts, &corpus);

    // Current behavior (Wave 2 bug): scam stream (330.0) vastly outscores clean 720p cached (68.0)
    assert!(scored_scam.score > scored_clean.score);
    assert_eq!(scored_scam.score, 330.0);
    assert_eq!(scored_clean.score, 68.0);
}

#[test]
fn inv06_debrid_cache_monotonicity_in_rank_and_pick() {
    let mut cached_low = mk_parsed("a", None, 0);
    cached_low.resolution = Resolution::P480;
    cached_low.cached.insert("rd".into(), true);

    let mut uncached_high = mk_parsed("b", None, 0);
    uncached_high.resolution = Resolution::UHD;

    let opts = ScoreOptions {
        active_debrids: vec!["rd".into()],
        prefer_addon_id: Some("b".into()),
        ..Default::default()
    };
    let corpus = CorpusStats::default();
    let s_cached = score_stream(cached_low, &opts, &corpus);
    let s_uncached = score_stream(uncached_high, &opts, &corpus);
    assert!(s_uncached.score > s_cached.score);

    let ranked = rank_and_pick(vec![s_uncached, s_cached], &["rd".into()], false);
    assert_eq!(ranked.all[0].parsed.stream.addon_id, "a");
    assert_eq!(ranked.primary.unwrap().parsed.stream.addon_id, "a");
}

use serde_json::json;
use std::time::Instant;
use vayra_core::{parser, scoring, trust, ScoreOptions, Stream, TrustOptions};

fn make_streams(count: usize) -> Vec<Stream> {
    let res = ["2160p", "1080p", "720p", "480p"];
    let srcs = ["BluRay.REMUX", "WEB-DL", "WEBRip", "BluRay", "HDRip", "HDCAM"];
    let codecs = ["HEVC.x265", "x264.H.264", "AV1", "AVC"];
    let hdrs = ["DV.HDR10", "HDR10+", "HDR", ""];
    let audios = ["TrueHD.7.1.Atmos", "DDP5.1", "DTS-HD.MA.5.1", "AAC.2.0", "AC3"];
    let groups = ["FraMeSToR", "FLUX", "NTb", "YTS", "RARBG", "QxR", "SubsPlease", "UNKNOWN"];
    let addons = [
        ("torrentio", "Torrentio"),
        ("comet", "Comet"),
        ("mediafusion", "MediaFusion"),
        ("knightcrawler", "KnightCrawler"),
        ("jackettio", "Jackettio"),
    ];
    let langs = [
        "🇬🇧 English",
        "🇫🇷 FRENCH MULTI",
        "🇪🇸 Spanish LATINO",
        "🇺🇸",
        "MULTI ENG ITA",
        "",
    ];

    let mut out = Vec::with_capacity(count);
    for i in 0..count {
        let r = res[i % res.len()];
        let src = srcs[(i / 4) % srcs.len()];
        let c = codecs[(i / 7) % codecs.len()];
        let hdr = if r == "2160p" || r == "1080p" {
            hdrs[(i / 3) % hdrs.len()]
        } else {
            ""
        };
        let aud = audios[(i / 5) % audios.len()];
        let grp = groups[(i / 2) % groups.len()];
        let (addon_id, addon_name) = addons[i % addons.len()];
        let lang = langs[(i / 6) % langs.len()];
        let year = if i % 15 == 0 { 2019 } else { 2024 };
        let title_base = if i % 23 == 0 {
            "Totally.Different.Movie"
        } else if i % 29 == 0 {
            "Dune.Part.Two.Trailer"
        } else {
            "Dune.Part.Two"
        };
        let size_gb = match r {
            "2160p" => 18.0 + (i % 50) as f64,
            "1080p" => 2.5 + (i % 12) as f64,
            _ => 0.9 + (i % 3) as f64 * 0.5,
        };
        let seeds = (i * 17) % 350;
        let cached_tag = match i % 3 {
            0 => "[RD+]",
            1 => "⚡ Real-Debrid",
            _ => "⏳ RD download",
        };
        let hdr_dot = if hdr.is_empty() {
            String::new()
        } else {
            format!("{hdr}.")
        };
        let filename = format!("{title_base}.{year}.{r}.{src}.{hdr_dot}{c}.{aud}-{grp}.mkv");
        let hash = format!("{:08x}{:032x}", i, i * 2654435761);
        out.push(Stream {
            name: Some(format!("{addon_name}\n{cached_tag} {r}")),
            title: Some(format!("{filename}\n👤 {seeds} 💾 {size_gb:.2} GB {lang}")),
            info_hash: Some(hash.clone()),
            file_idx: if i % 10 == 0 { Some(0) } else { None },
            url: if i % 4 == 0 {
                Some(format!("https://real-debrid.example/d/{hash}/file.mkv"))
            } else {
                None
            },
            behavior_hints: Some(json!({
                "filename": filename,
                "videoSize": (size_gb * (1024_f64 * 1024_f64 * 1024_f64)) as u64,
                "bingeGroup": format!("comet|rd|{r}"),
            })),
            addon_id: addon_id.to_string(),
            addon_name: addon_name.to_string(),
            addon_priority: Some((i % 5) as u32),
            addon_return_idx: Some(i as u32),
            ..Default::default()
        });
    }
    out
}

fn bench_ms<F: FnMut()>(iters: usize, mut f: F) -> f64 {
    f(); // warmup
    let mut times = Vec::with_capacity(iters);
    for _ in 0..iters {
        let t0 = Instant::now();
        f();
        times.push(t0.elapsed().as_secs_f64() * 1000.0);
    }
    times.sort_by(|a, b| a.total_cmp(b));
    times[times.len() / 2]
}

fn main() {
    let raw = make_streams(1500);
    let trust_opts = TrustOptions {
        kind: Some("movie".to_string()),
        expected_title: Some("Dune Part Two".to_string()),
        expected_year: Some(2024),
        release_date: Some("2024-03-01".to_string()),
        preferred_languages: vec!["English".to_string(), "French".to_string()],
        ..Default::default()
    };
    let score_opts = ScoreOptions {
        active_debrids: vec!["rd".to_string()],
        media_kind: Some("movie".to_string()),
        release_date: Some("2024-03-01".to_string()),
        runtime_minutes: Some(166),
        preferred_languages: vec!["English".to_string(), "French".to_string()],
        ..Default::default()
    };

    let parse_ms = bench_ms(10, || {
        let parsed: Vec<_> = raw.iter().cloned().map(parser::parse_stream).collect();
        std::hint::black_box(parsed);
    });

    let parsed_template: Vec<_> = raw.iter().cloned().map(parser::parse_stream).collect();

    let trust_ms = bench_ms(20, || {
        let res = trust::apply_trust(parsed_template.clone(), &trust_opts);
        std::hint::black_box(res.keep.len());
    });

    let kept_template = trust::apply_trust(parsed_template.clone(), &trust_opts).keep;

    let score_rank_ms = bench_ms(20, || {
        let corpus = scoring::compute_corpus_stats(&kept_template, &score_opts);
        let scored: Vec<_> = kept_template
            .iter()
            .cloned()
            .map(|p| scoring::score_stream(p, &score_opts, &corpus))
            .collect();
        let picker = scoring::rank_and_pick(
            scored,
            &score_opts.active_debrids,
            score_opts.respect_addon_order,
        );
        std::hint::black_box(picker.all.len());
    });

    let full_ms = bench_ms(10, || {
        let parsed: Vec<_> = raw.iter().cloned().map(parser::parse_stream).collect();
        let tr = trust::apply_trust(parsed, &trust_opts);
        let corpus = scoring::compute_corpus_stats(&tr.keep, &score_opts);
        let scored: Vec<_> = tr
            .keep
            .into_iter()
            .map(|p| scoring::score_stream(p, &score_opts, &corpus))
            .collect();
        let picker = scoring::rank_and_pick(
            scored,
            &score_opts.active_debrids,
            score_opts.respect_addon_order,
        );
        std::hint::black_box(picker.all.len());
    });

    println!(
        "{{\"parse_1500_ms\":{:.3},\"trust_1500_ms\":{:.3},\"score_rank_ms\":{:.3},\"full_pipeline_1500_ms\":{:.3}}}",
        parse_ms, trust_ms, score_rank_ms, full_ms
    );
}

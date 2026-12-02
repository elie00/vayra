#!/usr/bin/env node
import fs from "node:fs";
import { performance } from "node:perf_hooks";
import { createServer } from "vite";
import {
  initSync,
  parseStreams as wasmParseStreams,
  runPipelinePure as wasmRunPipelinePure,
  runPipelineParsed as wasmRunPipelineParsed,
} from "../vayra-core/pkg/vayra_core.js";

// Deterministic PRNG (Mulberry32) so BEFORE and AFTER datasets are byte-identical.
function makeRng(seed = 0x56415952) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

function hex40(rng, idx) {
  const h = idx.toString(16).padStart(8, "0");
  const r = Math.floor(rng() * 0xffffffff).toString(16).padStart(8, "0");
  return (h + r + h + r + h).slice(0, 40);
}

// Install a minimal in-memory localStorage mock so iptv modules run identically in Node.
if (typeof globalThis.localStorage === "undefined") {
  const store = new Map();
  store.set("harbor.settings", JSON.stringify({ iptvEpgOffsetHours: 1, iptvLiveContainer: "ts" }));
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => {
      store.set(String(k), String(v));
    },
    removeItem: (k) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    key: (i) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
}

function generateStreams(count) {
  const rng = makeRng(1337);
  const res = ["2160p", "1080p", "720p", "480p"];
  const srcs = ["BluRay.REMUX", "WEB-DL", "WEBRip", "BluRay", "HDRip", "HDCAM"];
  const codecs = ["HEVC.x265", "x264.H.264", "AV1", "AVC"];
  const hdrs = ["DV.HDR10", "HDR10+", "HDR", ""];
  const audios = ["TrueHD.7.1.Atmos", "DDP5.1", "DTS-HD.MA.5.1", "AAC.2.0", "AC3"];
  const groups = ["FraMeSToR", "FLUX", "NTb", "YTS", "RARBG", "QxR", "SubsPlease", "UNKNOWN"];
  const addons = [
    { id: "torrentio", name: "Torrentio" },
    { id: "comet", name: "Comet" },
    { id: "mediafusion", name: "MediaFusion" },
    { id: "knightcrawler", name: "KnightCrawler" },
    { id: "jackettio", name: "Jackettio" },
  ];
  const langs = [
    "🇬🇧 English",
    "🇫🇷 FRENCH MULTI",
    "🇪🇸 Spanish LATINO",
    "🇺🇸",
    "MULTI ENG ITA",
    "",
  ];
  const out = [];
  for (let i = 0; i < count; i++) {
    const r = pick(rng, res);
    const src = pick(rng, srcs);
    const c = pick(rng, codecs);
    const hdr = r === "2160p" || r === "1080p" ? pick(rng, hdrs) : "";
    const aud = pick(rng, audios);
    const grp = pick(rng, groups);
    const addon = pick(rng, addons);
    const lang = pick(rng, langs);
    const year = i % 15 === 0 ? 2019 : 2024;
    const isTrailer = i % 29 === 0;
    const isMismatch = i % 23 === 0;
    const titleBase = isMismatch
      ? "Totally.Different.Movie"
      : isTrailer
        ? "Dune.Part.Two.Trailer"
        : "Dune.Part.Two";
    const sizeGb =
      r === "2160p"
        ? (18 + rng() * 60).toFixed(2)
        : r === "1080p"
          ? (2.2 + rng() * 14).toFixed(2)
          : (0.7 + rng() * 2.5).toFixed(2);
    const seeds = Math.floor(rng() * 350);
    const cachedTag =
      i % 3 === 0 ? "[RD+]" : i % 3 === 1 ? "⚡ Real-Debrid" : "⏳ RD download";
    const filename = `${titleBase}.${year}.${r}.${src}.${hdr ? hdr + "." : ""}${c}.${aud}-${grp}.mkv`;
    const hash = hex40(rng, i % Math.max(1, Math.floor(count * 0.75)));
    out.push({
      addonId: addon.id,
      addonName: addon.name,
      addonPriority: i % 5,
      addonReturnIdx: i,
      name: `${addon.name}\n${cachedTag} ${r}`,
      title: `${filename}\n👤 ${seeds} 💾 ${sizeGb} GB ${lang}`,
      infoHash: hash,
      fileIdx: i % 10 === 0 ? 0 : undefined,
      url: i % 4 === 0 ? `https://real-debrid.example/d/${hash}/file.mkv` : undefined,
      behaviorHints: {
        filename,
        videoSize: Math.round(Number(sizeGb) * 1024 ** 3),
        bingeGroup: `comet|rd|${r}`,
      },
    });
  }
  return out;
}

function generateM3u(channelCount) {
  const rng = makeRng(2026);
  const groups = [
    "FR | TNT",
    "FR | INFO",
    "FR | SPORT",
    "US | BROADCAST",
    "US | NEWS",
    "US | SPORTS",
    "UK | ENTERTAINMENT",
    "BR | ESPORTES",
    "DE | KINO",
    "ES | CINE",
    "VOD | MOVIES 2024",
    "VOD | SERIES",
  ];
  const names = [
    "TF1 FHD",
    "France 2 HD",
    "France 24",
    "BFM TV",
    "ARTE HD",
    "ABC News",
    "ABC East HD",
    "CBS Sports Network",
    "ESPN HD",
    "ESPN2 HD",
    "FOX 5 New York",
    "CNN International",
    "HBO East",
    "BBC One HD",
    "ITV 1",
    "Globo SP",
    "SporTV 2",
    "Canal+ Sport",
    "US | VIP - Breaking News 24/7",
    "FR | CANAL+ CINEMA FHD",
  ];
  const lines = ["#EXTM3U"];
  for (let i = 0; i < channelCount; i++) {
    if (i % 250 === 0) {
      lines.push("#EXTINF:-1,══════════ DIVIDER ══════════");
      lines.push(`http://iptv.example/div/${i}.ts`);
    }
    const g = groups[i % groups.length];
    const n = `${pick(rng, names)} ${i % 40}`;
    const tvgId = `ch.${i % 500}.tv`;
    lines.push(
      `#EXTINF:-1 tvg-id="${tvgId}" tvg-name="${n}" tvg-logo="http://logo.example/${i % 100}.png" group-title="${g}",${n}`,
    );
    lines.push(`http://iptv.example/live/user/pass/${10000 + i}.ts`);
  }
  return lines.join("\n");
}

function generateXmltv(channelCount, programmeCount) {
  const parts = ['<?xml version="1.0" encoding="UTF-8"?>\n<tv>'];
  for (let c = 0; c < channelCount; c++) {
    parts.push(
      `<channel id="ch.${c}.tv"><display-name>Channel ${c} &amp; HD</display-name><icon src="http://logo.example/${c}.png"/></channel>`,
    );
  }
  const baseDay = 20260825;
  for (let p = 0; p < programmeCount; p++) {
    const ch = p % channelCount;
    const slot = Math.floor(p / channelCount);
    const startH = String(slot % 24).padStart(2, "0");
    const endH = String((slot + 1) % 24 || 23).padStart(2, "0");
    const startM = "0000";
    const endM = slot % 24 === 23 ? "5900" : "0000";
    const tz = p % 2 === 0 ? "+0200" : "-0500";
    const desc =
      p % 3 === 0
        ? `<![CDATA[Live broadcast &amp; highlights #${p}]]>`
        : `Episode ${p} &quot;Special&quot;`;
    parts.push(
      `<programme start="${baseDay}${startH}${startM} ${tz}" stop="${baseDay}${endH}${endM} ${tz}" channel="ch.${ch}.tv"><title lang="en">Show ${p % 200} &amp; More</title><desc lang="en">${desc}</desc><category lang="en">Series</category><icon src="http://img.example/${p % 100}.jpg"/></programme>`,
    );
  }
  parts.push("</tv>");
  return parts.join("\n");
}

function generateVodChannels(count) {
  const rng = makeRng(9090);
  const genres = ["Movies 2024", "VOD Films", "Series", "TV Shows", "Anime Series"];
  const titles = [
    "US | Dune Part Two (2024) 4K HDR",
    "FR | Anatomie d'une chute 2023 1080p MULTI",
    "Breaking Bad S01E01 1080p BluRay x265",
    "Breaking Bad S01E02 1080p BluRay x265",
    "The Bear S03E04 1080p WEB-DL",
    "Inception (2010) [1080p] [HEVC]",
    "Show Extra Ep 12",
  ];
  const out = [];
  for (let i = 0; i < count; i++) {
    const isSeries = i % 2 === 0;
    const base = pick(rng, titles);
    const g = genres[i % genres.length];
    const name = isSeries
      ? `Show ${i % 120} S0${(i % 4) + 1}E${String((i % 20) + 1).padStart(2, "0")} 1080p WEB-DL`
      : `${base} #${i}`;
    out.push({
      id: `pl1::vod-${i}::${i}`,
      tvgId: null,
      name,
      logo: `http://img.example/${i % 50}.jpg`,
      group: g,
      url: isSeries
        ? `http://vod.example/series/user/pass/${i}.mkv`
        : `http://vod.example/movie/user/pass/${i}.mp4`,
      catchupSource: null,
      durationSec: null,
      attrs: {},
    });
  }
  return out;
}

function bench(name, iterations, fn, warmup = 1) {
  for (let w = 0; w < warmup; w++) fn();
  const times = [];
  let lastResult;
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    lastResult = fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  const min = times[0];
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  process.stderr.write(`  [bench] ${name}: median=${median.toFixed(3)}ms (min=${min.toFixed(3)}ms)\n`);
  return { name, medianMs: median, minMs: min, meanMs: mean, iterations, lastResult };
}

async function main() {
  initSync({
    module: fs.readFileSync(new URL("../vayra-core/pkg/vayra_core_bg.wasm", import.meta.url)),
  });

  const vite = await createServer({
    logLevel: "silent",
    server: { middlewareMode: true },
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const parserMod = await vite.ssrLoadModule("/src/lib/streams/parser.ts");
    const trustMod = await vite.ssrLoadModule("/src/lib/streams/trust.ts");
    const scoringMod = await vite.ssrLoadModule("/src/lib/streams/scoring.ts");
    const m3uMod = await vite.ssrLoadModule("/src/lib/iptv/m3u.ts");
    const xmltvMod = await vite.ssrLoadModule("/src/lib/iptv/xmltv.ts");
    const topNetMod = await vite.ssrLoadModule("/src/lib/iptv/top-networks.ts");
    const groupRelMod = await vite.ssrLoadModule("/src/lib/iptv/group-relevance.ts");
    const countryMod = await vite.ssrLoadModule("/src/lib/iptv/country-detect.ts");
    const epgResMod = await vite.ssrLoadModule("/src/lib/iptv/epg-resolver.ts");
    const chTitleMod = await vite.ssrLoadModule("/src/lib/iptv/channel-title.ts");
    const vodMod = await vite.ssrLoadModule("/src/lib/iptv/vod.ts");
    const dividerMod = await vite.ssrLoadModule("/src/lib/iptv/divider-filter.ts");
    const cacheMod = await vite.ssrLoadModule("/src/lib/cache.ts");

    const tSetup = performance.now();
    const rawStreams = generateStreams(1500);
    process.stderr.write(`[setup] generated streams in ${(performance.now() - tSetup).toFixed(0)}ms\n`);
    const trustOpts = {
      kind: "movie",
      expectedTitle: "Dune Part Two",
      expectedYear: 2024,
      releaseDate: "2024-03-01",
      preferredLanguages: ["English", "French"],
    };
    const scoreOpts = {
      activeDebrids: ["rd"],
      mediaKind: "movie",
      releaseDate: "2024-03-01",
      runtimeMinutes: 166,
      preferredLanguages: ["English", "French"],
    };

    let t0 = performance.now();
    const tsParsedStreams = rawStreams.map((s) => parserMod.parseStream(s));
    process.stderr.write(`[setup] tsParsedStreams in ${(performance.now() - t0).toFixed(0)}ms\n`);
    t0 = performance.now();
    const wasmParsedStreams = wasmParseStreams(rawStreams);
    process.stderr.write(`[setup] wasmParsedStreams in ${(performance.now() - t0).toFixed(0)}ms\n`);

    t0 = performance.now();
    const m3uText = generateM3u(10000);
    const m3uChannels = m3uMod.parseM3u(m3uText, "src1");
    process.stderr.write(`[setup] m3u parsed in ${(performance.now() - t0).toFixed(0)}ms\n`);
    const xmltvText = generateXmltv(500, 20000);
    const results = [];
    const xmltvBench = bench(
      "iptv: parseXmltv (20k progs)",
      1,
      () => xmltvMod.parseXmltv(xmltvText),
      0,
    );
    const xmltvParsed = xmltvBench.lastResult;
    const epgByChannel = xmltvMod.indexProgramsByChannel(xmltvParsed.programs);
    const epgIndex = {
      byChannel: epgByChannel,
      channelMeta: xmltvParsed.channelMeta,
      fetchedAt: Date.now(),
    };
    const tvgIdCounts = epgResMod.computeTvgIdCounts(m3uChannels);
    const uniqueGroups = Array.from(new Set(m3uChannels.map((c) => c.group).filter(Boolean)));
    const usDefs = topNetMod.US_NETWORK_ROWS.flatMap((r) => r.networks);
    const vodChannels = generateVodChannels(5000);
    const vodPlaylist = [
      {
        id: "pl1",
        name: "VOD",
        url: "http://vod.example/m3u",
        epgUrl: null,
        channels: vodChannels,
        fetchedAt: Date.now(),
        groups: [],
      },
    ];
    const vodNames = new Map([["pl1", "VOD"]]);

    // 1. WASM vayra-core
    results.push(bench("wasm: parseStreams (1500)", 5, () => wasmParseStreams(rawStreams), 2));
    results.push(
      bench(
        "wasm: runPipelinePure (1500)",
        5,
        () => wasmRunPipelinePure(rawStreams, trustOpts, scoreOpts),
        2,
      ),
    );
    results.push(
      bench(
        "wasm: runPipelineParsed (1500)",
        5,
        () => wasmRunPipelineParsed(wasmParsedStreams, trustOpts, scoreOpts),
        2,
      ),
    );

    // 2. TS Streams pipeline
    results.push(
      bench(
        "ts-streams: parseStream x1500",
        5,
        () => rawStreams.map((s) => parserMod.parseStream(s)),
        2,
      ),
    );
    results.push(
      bench(
        "ts-streams: trust+corpus+score+rank (1500)",
        5,
        () => {
          const { keep } = trustMod.applyTrust(tsParsedStreams, trustOpts);
          const corpus = scoringMod.computeCorpusStats(keep, scoreOpts);
          const scored = keep.map((s) => scoringMod.scoreStream(s, scoreOpts, corpus));
          return scoringMod.rankAndPick(scored, scoreOpts.activeDebrids, false, false);
        },
        2,
      ),
    );

    // 3. IPTV
    results.push(bench("iptv: parseM3u (10k channels)", 5, () => m3uMod.parseM3u(m3uText, "src1"), 1));
    results.push(
      bench(
        "iptv: filterChannelsForDisplay (10k)",
        5,
        () => dividerMod.filterChannelsForDisplay(m3uChannels),
        1,
      ),
    );
    results.push(xmltvBench);
    results.push(
      bench(
        "iptv: indexProgramsByChannel (20k)",
        5,
        () => xmltvMod.indexProgramsByChannel(xmltvParsed.programs),
        1,
      ),
    );
    results.push(
      bench(
        "iptv: findCurrent x20k lookups",
        5,
        () => {
          const nowMs = Date.UTC(2026, 7, 25, 12, 30, 0);
          let hits = 0;
          for (const [, arr] of epgByChannel) {
            for (let k = 0; k < 40; k++) {
              if (xmltvMod.findCurrent(arr, nowMs + k * 60000).current) hits++;
            }
          }
          return hits;
        },
        1,
      ),
    );
    results.push(
      bench(
        "iptv: epgProgramsForChannel (10k)",
        3,
        () => {
          let total = 0;
          for (const ch of m3uChannels) {
            const p = epgResMod.epgProgramsForChannel(ch, epgIndex, tvgIdCounts);
            if (p) total += p.length;
          }
          return total;
        },
        1,
      ),
    );
    results.push(
      bench(
        "iptv: resolveNetworks US (10k)",
        3,
        () => topNetMod.resolveNetworks(m3uChannels, usDefs),
        1,
      ),
    );
    results.push(
      bench(
        "iptv: filterChannelsByRegion (10k)",
        5,
        () => topNetMod.filterChannelsByRegion(m3uChannels, "FR"),
        1,
      ),
    );
    results.push(
      bench(
        "iptv: sortGroupsByRelevance (500x10)",
        5,
        () => {
          const groups500 = Array.from({ length: 500 }, (_, i) => `${uniqueGroups[i % uniqueGroups.length]} ${i}`);
          let len = 0;
          for (let r = 0; r < 10; r++) {
            len += groupRelMod.sortGroupsByRelevance(groups500, "FR", ["French", "English"]).length;
          }
          return len;
        },
        1,
      ),
    );
    results.push(
      bench(
        "iptv: sortChannelsByGroupRelevance (10k)",
        5,
        () => groupRelMod.sortChannelsByGroupRelevance(m3uChannels, "FR", ["French", "English"]),
        1,
      ),
    );
    results.push(
      bench(
        "iptv: indexChannelsByCountry (10k)",
        5,
        () => countryMod.indexChannelsByCountry(m3uChannels),
        1,
      ),
    );
    results.push(
      bench(
        "iptv: extractTitleFromChannelName (5k)",
        5,
        () => {
          let n = 0;
          for (let i = 0; i < 5000; i++) {
            if (chTitleMod.extractTitleFromChannelName(m3uChannels[i].name).query) n++;
          }
          return n;
        },
        1,
      ),
    );
    results.push(
      bench(
        "iptv: buildVodLibrary (5k)",
        5,
        () => vodMod.buildVodLibrary(vodPlaylist, vodNames),
        1,
      ),
    );

    // 4. Cache
    results.push(
      bench(
        "cache: lruSet+lruGet (100k ops, max=1000)",
        5,
        () => {
          const map = new Map();
          let hits = 0;
          for (let i = 0; i < 100000; i++) {
            const k = `key-${i % 1500}`;
            if (i % 3 === 0) {
              if (cacheMod.lruGet(map, k) !== undefined) hits++;
            } else {
              cacheMod.lruSet(map, k, i, 1000);
            }
          }
          return hits;
        },
        1,
      ),
    );

    const summary = results.map((r) => ({
      name: r.name,
      medianMs: Number(r.medianMs.toFixed(3)),
      minMs: Number(r.minMs.toFixed(3)),
      meanMs: Number(r.meanMs.toFixed(3)),
    }));
    console.log(JSON.stringify({ node: process.version, benchmarks: summary }, null, 2));
  } finally {
    await vite.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

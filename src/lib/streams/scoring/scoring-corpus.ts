import type { ParsedStream } from "../types";
import { TRACKING_MIN_SEEDERS, type CorpusStats, type ScoreOptions } from "./scoring-types";

export function computeCorpusStats(streams: ParsedStream[], opts: ScoreOptions): CorpusStats {
  let days: number | null = null;
  if (opts.releaseDate) {
    const t = Date.parse(opts.releaseDate);
    if (!Number.isNaN(t)) days = (Date.now() - t) / 86_400_000;
  }

  let trustedTrackedCount = 0;
  let theater = 0;
  let webish = 0;
  const activeDebrids = opts.activeDebrids;
  for (let i = 0; i < streams.length; i++) {
    const s = streams[i];
    let tracked = s.url != null || (s.seeders != null && s.seeders >= TRACKING_MIN_SEEDERS);
    if (!tracked) {
      for (let d = 0; d < activeDebrids.length; d++) {
        if (s.cached[activeDebrids[d]] === true) {
          tracked = true;
          break;
        }
      }
    }
    if (!tracked) continue;
    trustedTrackedCount++;
    const src = s.source;
    if (src === "CAM" || src === "TS" || src === "HDTS" || src === "TC") theater++;
    else if (src === "WEB-DL" || src === "WEBRip" || src === "BluRay" || src === "BDRip") webish++;
  }

  const total = trustedTrackedCount || 1;
  return {
    daysSinceRelease: days,
    trustedTrackedFraction: trustedTrackedCount / Math.max(streams.length, 1),
    theaterCaptureFraction: theater / total,
    webishFraction: webish / total,
    trustedTrackedCount,
  };
}

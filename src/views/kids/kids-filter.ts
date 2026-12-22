import type { Meta } from "@/lib/cinemeta";

const KID_ALLOW_GENRES = new Set(["family", "animation", "kids"]);
const KID_BLOCK_GENRES = new Set(["horror", "thriller", "crime", "war", "war & politics"]);

export function dropUnreleased(metas: Meta[]): Meta[] {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const yearNow = now.getUTCFullYear();
  return metas.filter((m) => {
    if (m.releaseDate) return m.releaseDate.slice(0, 10) <= today;
    const y = m.releaseInfo ? parseInt(m.releaseInfo.slice(0, 4), 10) : NaN;
    return !Number.isFinite(y) || y <= yearNow;
  });
}

/**
 * Filters recommendations / similar titles inside Kids mode so mature or
 * non-family titles cannot leak from TMDB recommendation graphs.
 */
export function filterKidsSafe(metas: Meta[]): Meta[] {
  return dropUnreleased(metas).filter((m) => {
    const genres = (m.genres ?? []).map((g) => g.toLowerCase());
    if (genres.length === 0) return false;
    if (genres.some((g) => KID_BLOCK_GENRES.has(g))) return false;
    return genres.some((g) => KID_ALLOW_GENRES.has(g));
  });
}

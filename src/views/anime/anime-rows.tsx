import type { AddonRow } from "@/lib/addons";
import { fetchAnimeShelfPage, peekAnimeShelf } from "@/lib/anilist/anime-shelves";
import type { Meta } from "@/lib/cinemeta";
import {
  GENRE,
  jikanAiringNow,
  jikanByEra,
  jikanByGenre,
  jikanTopAiring,
  jikanTopAnime,
  jikanTopMovies,
  jikanTopPopular,
  jikanTopTv,
  jikanUnderratedGems,
  jikanUpcoming,
  peekJikanAiringNow,
  peekJikanByEra,
  peekJikanByGenre,
  peekJikanTopAiring,
  peekJikanTopAnime,
  peekJikanTopMovies,
  peekJikanTopPopular,
  peekJikanTopTv,
  peekJikanUnderratedGems,
  peekJikanUpcoming,
} from "@/lib/providers/jikan";

export type RowPool = "general" | "era" | "genre";

export type Spec = {
  key: string;
  title: string;
  fetcher: (page: number) => Promise<Meta[]>;
  peek?: () => { metas: Meta[]; fresh: boolean } | null;
  eager?: boolean;
  rank?: boolean;
  pool?: RowPool;
};

function anilistSpec(
  key: string,
  title: string,
  jikanFetcher: (page: number) => Promise<Meta[]>,
  jikanPeek: () => { metas: Meta[]; fresh: boolean } | null,
  opts?: { eager?: boolean; rank?: boolean; pool?: RowPool },
): Spec {
  return {
    key,
    title,
    ...opts,
    peek: () => peekAnimeShelf(key) ?? jikanPeek(),
    fetcher: (page = 1) =>
      fetchAnimeShelfPage(key, page)
        .then((ms) => (ms.length > 0 ? ms : jikanFetcher(page)))
        .catch(() => jikanFetcher(page)),
  };
}

export const SPECS: Spec[] = [
  anilistSpec("airing", "Airing Now", jikanAiringNow, () => peekJikanAiringNow(1), { eager: true }),
  anilistSpec("top-airing", "Top Airing on MAL", jikanTopAiring, () => peekJikanTopAiring(1), { eager: true, rank: true }),
  anilistSpec("upcoming", "Upcoming Season", jikanUpcoming, () => peekJikanUpcoming(1), { eager: true }),
  anilistSpec("top-tv", "Top Series on MAL", jikanTopTv, () => peekJikanTopTv(1), { eager: true, rank: true }),
  anilistSpec("top-movies", "Top Movies on MAL", jikanTopMovies, () => peekJikanTopMovies(1), { eager: true }),
  anilistSpec("popular", "Most Popular on MAL", jikanTopPopular, () => peekJikanTopPopular(1), { eager: true }),
  anilistSpec("all-time", "Top Rated on MAL", jikanTopAnime, () => peekJikanTopAnime(1)),
  anilistSpec("gems", "Hidden Gems on MAL", jikanUnderratedGems, () => peekJikanUnderratedGems(1)),
  anilistSpec(
    "era-2020s",
    "2020s Hits",
    (p) => jikanByEra("2020-01-01", "2029-12-31", p),
    () => peekJikanByEra("2020-01-01", "2029-12-31", 1),
    { pool: "era" },
  ),
  anilistSpec(
    "era-2010s",
    "2010s Classics",
    (p) => jikanByEra("2010-01-01", "2019-12-31", p),
    () => peekJikanByEra("2010-01-01", "2019-12-31", 1),
    { pool: "era" },
  ),
  anilistSpec(
    "era-2000s",
    "2000s Era",
    (p) => jikanByEra("2000-01-01", "2009-12-31", p),
    () => peekJikanByEra("2000-01-01", "2009-12-31", 1),
    { pool: "era" },
  ),
  anilistSpec(
    "era-1990s",
    "Foundation Years (90s)",
    (p) => jikanByEra("1990-01-01", "1999-12-31", p),
    () => peekJikanByEra("1990-01-01", "1999-12-31", 1),
    { pool: "era" },
  ),
  anilistSpec("genre-action", "Action & Adventure", (p) => jikanByGenre(GENRE.Action, p), () => peekJikanByGenre(GENRE.Action, 1), { pool: "genre" }),
  anilistSpec("genre-romance", "Romance", (p) => jikanByGenre(GENRE.Romance, p), () => peekJikanByGenre(GENRE.Romance, 1), { pool: "genre" }),
  anilistSpec("genre-slice", "Slice of Life", (p) => jikanByGenre(GENRE.SliceOfLife, p), () => peekJikanByGenre(GENRE.SliceOfLife, 1), { pool: "genre" }),
  anilistSpec("genre-mecha", "Mecha", (p) => jikanByGenre(GENRE.Mecha, p), () => peekJikanByGenre(GENRE.Mecha, 1), { pool: "genre" }),
  anilistSpec("genre-fantasy", "Fantasy", (p) => jikanByGenre(GENRE.Fantasy, p), () => peekJikanByGenre(GENRE.Fantasy, 1), { pool: "genre" }),
  anilistSpec("genre-scifi", "Sci-Fi", (p) => jikanByGenre(GENRE.SciFi, p), () => peekJikanByGenre(GENRE.SciFi, 1), { pool: "genre" }),
  anilistSpec("genre-psych", "Psychological", (p) => jikanByGenre(GENRE.Psychological, p), () => peekJikanByGenre(GENRE.Psychological, 1), { pool: "genre" }),
  anilistSpec("genre-horror", "Horror & Supernatural", (p) => jikanByGenre(GENRE.Horror, p), () => peekJikanByGenre(GENRE.Horror, 1), { pool: "genre" }),
];

export const HERO_KEYS = new Set(["airing", "top-airing", "upcoming", "popular"]);
export const TOP_PICKS_KEY = "top-airing";

export const ROW_MIN_VISIBLE = 12;
export const ROW_MAX_PAGES = 5;

export type RowState = { metas: Meta[]; page: number; hasMore: boolean; ready: boolean };

export const EMPTY_ROW: RowState = { metas: [], page: 1, hasMore: false, ready: false };

export function isAnimeRow(row: AddonRow): boolean {
  if (row.type === "anime") return true;
  const nameLower = (row.name ?? "").toLowerCase();
  if (/\b(anime|mal|anilist|kitsu|aniworld|crunchyroll|funimation)\b/.test(nameLower)) return true;
  const sample = row.metas.slice(0, 6);
  if (sample.length === 0) return false;
  const animeIds = sample.filter(
    (m) => m.id.startsWith("kitsu:") || m.id.startsWith("mal:") || m.id.startsWith("anilist:"),
  ).length;
  return animeIds / sample.length >= 0.5;
}

export function RowSkeleton({ title }: { title: string }) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-baseline justify-between px-1">
        <h2 className="font-display text-[26px] font-medium text-ink/85">{title}</h2>
      </div>
      <div className="flex gap-5 overflow-hidden px-1">
        {Array.from({ length: 7 }).map((_, i) => (
          <div
            key={i}
            className="flex-shrink-0 animate-pulse rounded-2xl bg-elevated/60"
            style={{ width: 144, aspectRatio: "2 / 3", animationDelay: `${i * 80}ms` }}
          />
        ))}
      </div>
    </div>
  );
}

import { MOVIE_GENRES, TV_GENRES } from "./tags";

export type ShelfTranslator = (key: string, vars?: Record<string, string | number>) => string;

const KNOWN_GENRES = new Set<string>([
  ...Object.keys(MOVIE_GENRES),
  ...Object.keys(TV_GENRES),
  "Science Fiction",
  "War & Politics",
  "TV Movie",
  "Kids",
  "News",
  "Reality",
  "Soap",
  "Talk",
]);

export function translateFeedText(raw: string, t: ShelfTranslator): string {
  const direct = t(raw);
  if (direct !== raw) return direct;

  const topTv = /^Top Rated (.+) Series$/.exec(raw);
  if (topTv && KNOWN_GENRES.has(topTv[1])) {
    return t("Top Rated {genre} Series", { genre: t(topTv[1]) });
  }

  const newTv = /^New (.+) Series$/.exec(raw);
  if (newTv && KNOWN_GENRES.has(newTv[1])) {
    return t("New {genre} Series", { genre: t(newTv[1]) });
  }

  const topGenre = /^Top Rated (.+)$/.exec(raw);
  if (topGenre && KNOWN_GENRES.has(topGenre[1])) {
    return t("Top Rated {genre}", { genre: t(topGenre[1]) });
  }

  const newGenre = /^New in (.+)$/.exec(raw);
  if (newGenre && KNOWN_GENRES.has(newGenre[1])) {
    return t("New in {genre}", { genre: t(newGenre[1]) });
  }

  const shortTonight = /^A Short Tonight: (.+) Under 90$/.exec(raw);
  if (shortTonight && KNOWN_GENRES.has(shortTonight[1])) {
    return t("A Short Tonight: {genre} Under 90", { genre: t(shortTonight[1]) });
  }

  const blend = /^(.+) \+ (.+)$/.exec(raw);
  if (blend && KNOWN_GENRES.has(blend[1]) && KNOWN_GENRES.has(blend[2])) {
    return t("{a} + {b}", { a: t(blend[1]), b: t(blend[2]) });
  }

  const gemsDecade = /^Hidden Gems from the (\d+)s$/.exec(raw);
  if (gemsDecade) {
    return t("Hidden Gems from the {decade}s", { decade: gemsDecade[1] });
  }

  const quietlyDecade = /^Quietly great, (\d+)s$/.exec(raw);
  if (quietlyDecade) {
    return t("Quietly great, {decade}s", { decade: quietlyDecade[1] });
  }

  const bestDecade = /^Best of the (\d+)s$/.exec(raw);
  if (bestDecade) {
    return t("Best of the {decade}s", { decade: bestDecade[1] });
  }

  const gemsDotDecade = /^Hidden Gems · (\d+)s$/.exec(raw);
  if (gemsDotDecade) {
    return t("Hidden Gems · {decade}s", { decade: gemsDotDecade[1] });
  }

  const fromDecade = /^From the (\d+)s$/.exec(raw);
  if (fromDecade) {
    return t("From the {decade}s", { decade: fromDecade[1] });
  }

  const provider = /^On (.+), picked for you$/.exec(raw);
  if (provider) {
    return t("On {service}, picked for you", { service: provider[1] });
  }

  const moreFrom = /^More from (.+)$/.exec(raw);
  if (moreFrom && raw !== "More from a Favorite Director") {
    return t("More from {name}", { name: moreFrom[1] });
  }

  const starring = /^Starring (.+)$/.exec(raw);
  if (starring && raw !== "Starring a Favorite") {
    return t("Starring {name}", { name: starring[1] });
  }

  const mood = /^(This Morning|This Afternoon|Tonight|Late Night) · (.+)$/.exec(raw);
  if (mood) {
    return t("{session} · {mood}", { session: t(mood[1]), mood: t(mood[2]) });
  }

  const topShort = /^Top (.+)$/.exec(raw);
  if (topShort && KNOWN_GENRES.has(topShort[1])) {
    return t("Top {genre}", { genre: t(topShort[1]) });
  }

  return direct;
}

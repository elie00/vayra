// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { emptyLumaDocument } from "@/lib/luma/storage";
import { clearResume, saveResumeBatch } from "@/lib/resume";
import { detailPlaybackId } from "./detail-playback-id";

const imdb = { id: "tt0141842", type: "series" } as const;
const detail = { id: 1398, kind: "tv", imdbId: imdb.id } as const;
const tmdb = "tmdb:tv:1398";
const episode = { season: 1, episode: 1 };
const doc = emptyLumaDocument("test");
beforeEach(() => {
  localStorage.clear();
  saveResumeBatch([{ id: tmdb, ...episode, ms: 28737, t: 100 }]);
});

it("resumes the exact episode from the history poster under its verified counterpart", () => {
  expect(detailPlaybackId(imdb, detail, episode, doc)).toBe(tmdb);
  expect(detailPlaybackId(imdb, detail, { ...episode, episode: 2 }, doc)).toBe(imdb.id);
  expect(detailPlaybackId(imdb, { ...detail, imdbId: "tt000001" }, episode, doc)).toBe(imdb.id);
  expect(detailPlaybackId(imdb, { ...detail, kind: "movie" }, episode, doc)).toBe(imdb.id);
  expect(detailPlaybackId(imdb, detail, episode, { ...doc, preferences: { ...doc.preferences, rememberActivity: false } })).toBe(imdb.id);
});

it("respects the newest rewind and a later explicit removal across both IDs", () => {
  saveResumeBatch([{ id: imdb.id, ...episode, ms: 14500, t: 200 }]);
  expect(detailPlaybackId({ ...imdb, id: tmdb }, detail, episode, doc)).toBe(imdb.id);
  clearResume(tmdb, 1, 1);
  expect(detailPlaybackId(imdb, detail, episode, doc)).toBe(tmdb);
});

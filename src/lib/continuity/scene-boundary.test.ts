// @vitest-environment jsdom
import { lumaStore } from "@/lib/luma/store";
import { expect, it } from "vitest";
import { indexWatchedCues, searchWatchedScenes } from "./scene-memory";

const meta = { id: "tt0141842", type: "series" as const, name: "Les Soprano" };
const episode = { season: 1, episode: 1 };
const base = {
  metaId: meta.id,
  mediaType: meta.type,
  title: meta.name,
  ...episode,
  durationMs: 3_600_000,
};
it("mémoire des scènes — un saut de 10 s à 23 min 14 ne doit pas dévoiler une scène sautée à 15 min", () => {
  const cues = [
    { start: 8, end: 9, text: "Bonjour tout le monde" },
    { start: 900, end: 905, text: "La révélation du testament secret" },
    { start: 1395, end: 1399, text: "Le rendez-vous au musée" },
  ];
  for (const maxWatchedSec of [10, 1394])
    indexWatchedCues({ ...base, type: meta.type, cues, watchedFromSec: maxWatchedSec === 10 ? 0 : 1394, maxWatchedSec });
  expect(searchWatchedScenes("Bonjour")).toHaveLength(1);
  expect(searchWatchedScenes("musée")).toHaveLength(0);
  expect(searchWatchedScenes("testament").map((h) => h.metaId)).toEqual([]);
  lumaStore().clearResumeForMeta(meta.id);
  expect(searchWatchedScenes("Bonjour")).toHaveLength(0);
});

// @vitest-environment jsdom
import { expect, it } from "vitest";
import { readResumeMs, saveResumeMs } from "./resume";
import { readPlayerPrefs, writePlayerPrefs } from "./player-prefs";
import { manualWatchedState, setManualWatched } from "./manual-watched";
import { localCwEntry, saveLocalCw } from "./local-cw";
import { isMovieWatchedLocal, setMovieWatchedLocal } from "./movie-watched";

it("keeps the original profile's history without leaking cached data on a switch", () => {
  const select = (activeId: string) => localStorage.setItem("harbor.profiles.v1", JSON.stringify({
    activeId, profiles: [{ id: "alice", isPrimary: true }, { id: "bob" }],
  }));
  saveResumeMs("series", 1394000, 1, 1);
  writePlayerPrefs("series", { audioLang: "en", subLang: "fr" });
  setManualWatched("series", 1, 2, true);
  setMovieWatchedLocal("movie", true);
  saveLocalCw({ id: "movie2", name: "Film", type: "movie", positionMs: 12000, durationMs: 500000, t: 10 });
  select("bob");
  expect(readResumeMs("series", 1, 1)).toBe(0);
  expect(readPlayerPrefs("series")).toBeNull();
  expect(manualWatchedState("series", 1, 2)).toBeUndefined();
  expect(isMovieWatchedLocal("movie")).toBe(false);
  expect(localCwEntry("movie2")).toBeNull();
  saveResumeMs("series", 30000, 1, 1);
  writePlayerPrefs("series", { subsOff: true });
  select("alice");
  expect(readResumeMs("series", 1, 1)).toBe(1394000);
  expect(readPlayerPrefs("series")?.subLang).toBe("fr");
  expect(manualWatchedState("series", 1, 2)).toBe(true);
  expect(isMovieWatchedLocal("movie")).toBe(true);
  expect(localCwEntry("movie2")?.positionMs).toBe(12000);
});

it("copies language preferences, including explicit off, without copying local calibration", async () => {
  const { portableLanguages, importLanguages } = await import("./player-prefs");
  writePlayerPrefs("a", { audioLang: "en", subLang: "fr-CA", subsOff: true, subDelaySec: 1.5, rate: 1.5 });
  const choice = portableLanguages("a");
  expect(choice).toEqual({ audioLang: "en", subLang: "fr-CA", subsOff: true, languageUpdatedAt: expect.any(Number) });
  importLanguages("b", choice);
  importLanguages("b", { audioLang: "es", languageUpdatedAt: 1 });
  expect(readPlayerPrefs("b")).toMatchObject({ audioLang: "en", subLang: "fr-CA", subsOff: true });
  expect(readPlayerPrefs("b")?.subDelaySec).toBeUndefined();
});

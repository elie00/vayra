// @vitest-environment jsdom
import { expect, it } from "vitest";
import { recapSeconds, playedSeconds, viewingProgress } from "./viewing-progress";
import { getEpisodeProgress } from "./episode-progress";
import { saveResumeMs } from "./resume";
import { isCwMember } from "./stremio";

it.each([0.8, 0.85, 0.87, 0.89999, 0.9, 0.92, 1])("agrees across playback, episode and movie cards at %s", (ratio) => {
  const ms = ratio * 3_600_000;
  saveResumeMs("tt123", ms, 1, 1, 3_600_000);
  const progress = getEpisodeProgress("tt123", 1, 1, 52, null, new Set());
  expect(progress.watched).toBe(ratio >= 0.9);
  expect(viewingProgress(ms, 3_600_000).resume).toBe(progress.watched ? 0 : ms);
  expect(isCwMember({ _id: "tt123", type: "movie", name: "Test", removed: false, temp: false,
    _ctime: "", _mtime: "", state: { timeOffset: ms, duration: 3_600_000 } })).toBe(!progress.watched);
});

it("requires a real duration or an explicit end and ignores invalid positions", () => {
  expect(viewingProgress(1394, 0).resume).toBe(1394);
  expect(viewingProgress(1394, 0, true).finished).toBe(true);
  expect(viewingProgress(NaN, 3600).resume).toBe(0);
});
it("does not mistake skipping to 23:14 or backgrounding for engagement", () => {
  expect(playedSeconds(1394, 1)).toBe(0);
  expect(playedSeconds(-50, 1)).toBe(0);
  expect(playedSeconds(120, 120)).toBe(0);
  expect(playedSeconds(2, 1, 2)).toBe(1);
  expect(playedSeconds(0.5, 1, 0.5)).toBe(1);
});
it("offers only earlier footage, after an absence, without changing the saved point", () => {
  const after = (hours: number, position = 1394) => recapSeconds(position, 1000, 1000 + hours * 3600000);
  expect([after(1), after(6), after(24), after(168)]).toEqual([0, 20, 45, 90]);
  expect(after(168, 60)).toBe(30);
  expect(after(168, 32)).toBe(0);
});

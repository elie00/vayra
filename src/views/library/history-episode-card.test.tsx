// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { addLocalEntries } from "@/lib/local-library";
import { HistoryEpisodeCard } from "./history-episode-card";
import type { HistoryEntry } from "./history-tab";

const actions = vi.hoisted(() => ({ openMeta: vi.fn(), openPicker: vi.fn(), openPlayer: vi.fn() }));
vi.mock("@/lib/view", () => ({ useView: () => actions }));
vi.mock("@/lib/settings", () => ({ useSettings: () => ({ settings: {} }) }));
vi.mock("@/lib/context-menu", () => ({ useContextMenu: () => ({ open: vi.fn() }) }));
vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("@/lib/series-episodes", () => ({ fetchSeasonEpisodes: vi.fn() }));

const meta = { id: "tt0141842", type: "series" as const, name: "Test" };
const entry: HistoryEntry = {
  key: meta.id, meta, date: null, progress: 0.3, durationMs: 3600000, timeOffsetMs: 1080000,
  watched: false, watchedAt: null, season: 1, episode: 2,
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
});

function click(data: HistoryEntry, play = true) {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    act(() => root.render(<HistoryEpisodeCard entry={data} />));
    const button = host.querySelector<HTMLButtonElement>(play ? 'button[aria-label="Play"]' : "button");
    act(() => button!.click());
  } finally {
    act(() => root.unmount());
  }
}

it.each([0, 1])("distinguishes episode details from playback for season %i", (season) => {
  const episode = { season, episode: 2 };
  click({ ...entry, season }, false);
  expect(actions.openMeta).toHaveBeenCalledWith(meta, { episodeHint: episode });
  expect(actions.openPicker).not.toHaveBeenCalled();
  click({ ...entry, season });
  expect(actions.openMeta).toHaveBeenCalledOnce();
  expect(actions.openPicker).toHaveBeenCalledWith(meta, episode, { autoPlay: true, resume: true });
});

it("does not guess the episode when history only identifies the series", () => {
  click({ ...entry, episode: undefined });
  expect(actions.openMeta).toHaveBeenCalledWith(meta, undefined);
  expect(actions.openPicker).not.toHaveBeenCalled();
});

it("keeps local files out of the stream picker", () => {
  addLocalEntries([{
    id: "fixture", type: "show", title: "Test", path: "/test.mp4", filename: "test.mp4",
    year: null, season: 1, episode: 2, addedAt: 1,
  }]);
  click({ ...entry, meta: { ...meta, id: "local:fixture" } });
  expect(actions.openPlayer).toHaveBeenCalledWith(expect.objectContaining({ url: "/test.mp4" }));
  expect(actions.openPicker).not.toHaveBeenCalled();
});

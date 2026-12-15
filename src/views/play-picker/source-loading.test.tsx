// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearPickerCache, peekPickerCache } from "@/lib/picker-cache";
import { DEFAULT } from "@/lib/settings/defaults";
import { runPipeline, type PipelineResult } from "@/lib/streams/pipeline";
import { parseStream } from "@/lib/streams/parser";
import { scoreStream } from "@/lib/streams/scoring";
import { usePipelineResult } from "./use-pipeline-result";
import { useAddons } from "./use-addons";

vi.mock("@/lib/streams/pipeline", () => ({ runPipeline: vi.fn() }));

const meta = { id: "tmdb:movie:200", type: "movie" as const, name: "Test" };
const input = { meta, episode: undefined, imdbId: null, addons: [], debrids: [], settings: DEFAULT, strictMode: false, filterDisabled: false };
const raw = { addonId: "fixture", addonName: "Fixture", title: "Test.1080p.mkv" };
const scored = scoreStream(parseStream(raw), { activeDebrids: [] });
const result: PipelineResult = {
  picker: { all: [scored], primary: scored, byTier: {} },
  raw: { addon: [raw], library: [] },
  rejected: [],
};
let root: Root;
let latest: ReturnType<typeof usePipelineResult>;
const run = vi.mocked(runPipeline);
function Picker({ ids, settled = true }: { ids: string[] | null; settled?: boolean }) {
  latest = usePipelineResult({ ...input, streamIds: ids, idsSettled: settled });
  return null;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.createElement("div"));
  run.mockReset().mockResolvedValue(result);
  clearPickerCache();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("reuses a complete search only while its identifiers match", async () => {
  await act(async () => root.render(<Picker ids={[meta.id]} />));
  await act(async () => root.render(<Picker ids={[meta.id]} />));
  expect(run).toHaveBeenCalledOnce();
  await act(async () => root.render(<Picker ids={[meta.id, "tt9999999"]} />));
  expect(run.mock.calls.map(([q]) => q.request.ids)).toEqual([[meta.id], [meta.id, "tt9999999"]]);
});

it("restarts discovery if a previous picker closed after the first preview", async () => {
  run.mockImplementationOnce(async (_q, _s, partial) => {
    partial?.(result);
    return new Promise(() => {});
  });
  await act(async () => root.render(<Picker ids={[meta.id]} />));
  expect(peekPickerCache(meta)?.complete).toBe(false);
  await act(async () => root.render(null));
  expect(run.mock.calls[0][1].aborted).toBe(true);
  await act(async () => root.render(<Picker ids={[meta.id]} />));
  expect(run).toHaveBeenCalledTimes(2);
  expect(peekPickerCache(meta)?.complete).toBe(true);
});

it("ends the loading state only once the identifier lookup settles", async () => {
  await act(async () => root.render(<Picker ids={null} settled={false} />));
  expect(latest.loading).toBe(true);
  await act(async () => root.render(<Picker ids={null} />));
  expect(latest.loading).toBe(false);
  expect(latest.pipelineDone).toBe(true);
  expect(run).not.toHaveBeenCalled();
});

it("uses the Kitsu episode when IMDb numbering does not match the requested ID", async () => {
  const anime = { id: "kitsu:900", name: "Fixture", type: "series" as const };
  const episode = { season: 1, episode: 13, imdbSeason: 2, imdbEpisode: 1 };
  const ids = ["kitsu:900:13"];
  function Anime() {
    usePipelineResult({ ...input, meta: anime, episode, streamIds: ids, imdbId: "tt9999999" });
    return null;
  }
  await act(async () => root.render(<Anime />));
  const [query] = run.mock.calls[0];
  expect(query.query).toMatchObject({ season: 1, episode: 13 });
  expect(query.trust).toMatchObject({ expectedSeason: 1, expectedEpisode: 13 });
});

it("keeps warm addons stable during the initial request", async () => {
  const ids = [meta.id];
  run.mockImplementation(() => new Promise(() => {}));
  function WarmPicker() {
    const { addons } = useAddons(null, DEFAULT);
    usePipelineResult({ ...input, streamIds: ids, addons });
    return null;
  }
  await act(async () => root.render(<WarmPicker />));
  expect(run).toHaveBeenCalledOnce();
  expect(run.mock.calls[0][1].aborted).toBe(false);
});

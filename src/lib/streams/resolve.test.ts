import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  torrentEngineAdd: vi.fn(),
  torrentEngineSelect: vi.fn(),
  torrentEngineRemove: vi.fn(),
  localTorrentAllowed: vi.fn(),
  fullDownloadEnabled: vi.fn(),
  lastEngineAddError: vi.fn(),
}));

vi.mock("@/lib/safe-fetch", () => ({ safeFetch: vi.fn() }));
vi.mock("@/lib/debug", () => ({ dwarn: vi.fn() }));
vi.mock("@/lib/torrent/local-engine", () => ({
  lastEngineAddError: mocks.lastEngineAddError,
  torrentEngineAdd: mocks.torrentEngineAdd,
  torrentEngineSelect: mocks.torrentEngineSelect,
  torrentEngineRemove: mocks.torrentEngineRemove,
}));
vi.mock("@/lib/torrent/full-download", () => ({
  fullDownloadEnabled: mocks.fullDownloadEnabled,
  startFullDownload: vi.fn(),
}));
vi.mock("@/lib/torrent/stremio-stream", () => ({
  directTorrentEnabled: () => true,
  engineP2pEligible: () => true,
  isVideoFile: (f: { name: string }) => /\.(mkv|mp4)$/i.test(f.name),
  localTorrentAllowed: mocks.localTorrentAllowed,
  trackersFromSources: () => [],
}));

import type { ParsedStream } from "./types";
import { resolveStream } from "./resolve";

const batch = {
  infoHash: "abcdef0123456789abcdef0123456789abcdef01",
  sources: [],
} as unknown as ParsedStream;

beforeEach(() => {
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.localTorrentAllowed.mockReturnValue(true);
  mocks.fullDownloadEnabled.mockReturnValue(false);
  mocks.torrentEngineSelect.mockResolvedValue(undefined);
  mocks.torrentEngineRemove.mockResolvedValue(undefined);
  mocks.lastEngineAddError.mockReturnValue(null);
});

describe("resolveStream when the local engine cannot open a torrent", () => {
  async function failWith(error: string | null) {
    mocks.torrentEngineAdd.mockResolvedValue(null);
    mocks.lastEngineAddError.mockReturnValue(error);
    const r = await resolveStream(batch, [], new AbortController().signal, true, true);
    return r.ok ? null : r.code;
  }

  it("tells a torrent nobody describes apart from an engine still starting", async () => {
    expect(await failWith("metadata timed out after retry: metadata timed out")).toBe("engine-no-metadata");
    expect(await failWith("engine not ready")).toBe("engine-not-ready");
    expect(await failWith(null)).toBe("engine-not-ready");
  });

  it("keeps the engine's other refusals distinct from a missing peer swarm", async () => {
    expect(await failWith("no peers")).toBe("engine-no-peers");
    expect(await failWith("torrent init timed out")).toBe("engine-error");
    expect(await failWith("error reading torrent: invalid bencode")).toBe("engine-error");
  });
});

describe("resolveStream over the local engine", () => {
  it("picks the file the absolute episode number names", async () => {
    mocks.torrentEngineAdd.mockResolvedValue({
      info_hash: "ABCDEF0123456789ABCDEF0123456789ABCDEF01",
      stream_base: "http://127.0.0.1:11470/stream",
      files: [
        { idx: 0, name: "[Grp] Show - 1042 [1080p].mkv", length: 700 },
        { idx: 1, name: "[Grp] Show - 1043 [1080p].mkv", length: 500 },
      ],
    });

    const r = await resolveStream(batch, [], new AbortController().signal, true, true, {
      season: 22,
      episode: 3,
      absolute: 1043,
    });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.fileIdx).toBe(1);
    expect(r.data.filesize).toBe(500);
    expect(r.data.url).toBe(
      "http://127.0.0.1:11470/stream/abcdef0123456789abcdef0123456789abcdef01/1",
    );
  });

  it("still matches SxxExx when there is no absolute number", async () => {
    mocks.torrentEngineAdd.mockResolvedValue({
      info_hash: "ABCDEF0123456789ABCDEF0123456789ABCDEF01",
      stream_base: "http://127.0.0.1:11470/stream",
      files: [
        { idx: 0, name: "Show.S02E01.mkv", length: 900 },
        { idx: 1, name: "Show.S02E02.mkv", length: 100 },
      ],
    });

    const r = await resolveStream(batch, [], new AbortController().signal, true, true, {
      season: 2,
      episode: 2,
      absolute: null,
    });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.fileIdx).toBe(1);
  });

  it("falls back to the largest file when nothing matches", async () => {
    mocks.torrentEngineAdd.mockResolvedValue({
      info_hash: "ABCDEF0123456789ABCDEF0123456789ABCDEF01",
      stream_base: "http://127.0.0.1:11470/stream",
      files: [
        { idx: 0, name: "sample.mkv", length: 10 },
        { idx: 1, name: "feature.mkv", length: 9000 },
      ],
    });

    const r = await resolveStream(batch, [], new AbortController().signal, true, true, {
      season: 9,
      episode: 9,
      absolute: 999,
    });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.fileIdx).toBe(1);
  });

  it("skips redundant torrentEngineSelect when torrent_engine_add already started the chosen file", async () => {
    mocks.torrentEngineAdd.mockResolvedValue({
      info_hash: "ABCDEF0123456789ABCDEF0123456789ABCDEF01",
      stream_base: "http://127.0.0.1:11470/stream",
      files: [{ idx: 0, name: "movie.mkv", length: 9000 }],
      started_file_idx: 0,
    });

    const r = await resolveStream({ ...batch, fileIdx: 0 }, [], new AbortController().signal, true, true);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.filesize).toBe(9000);
    expect(mocks.torrentEngineAdd).toHaveBeenCalledWith(
      expect.stringContaining("magnet:?xt=urn:btih:"),
      [],
      0,
      true,
    );
    expect(mocks.torrentEngineSelect).not.toHaveBeenCalled();
  });

  it("removes a late-resolving torrent if the caller aborts during torrentEngineAdd", async () => {
    let resolveAdd!: (v: unknown) => void;
    mocks.torrentEngineAdd.mockImplementation(
      () => new Promise((r) => { resolveAdd = r; }),
    );
    const ac = new AbortController();
    const pending = resolveStream(batch, [], ac.signal, true, true);
    ac.abort();
    const res = await pending;
    expect(res.ok).toBe(false);

    resolveAdd({
      info_hash: "ABCDEF0123456789ABCDEF0123456789ABCDEF01",
      stream_base: "http://127.0.0.1:11470/stream",
      files: [{ idx: 0, name: "movie.mkv", length: 9000 }],
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.torrentEngineRemove).toHaveBeenCalledWith(
      "ABCDEF0123456789ABCDEF0123456789ABCDEF01",
      false,
    );
  });

  it("removes an added torrent if aborted during torrentEngineSelect", async () => {
    mocks.torrentEngineAdd.mockResolvedValue({
      info_hash: "ABCDEF0123456789ABCDEF0123456789ABCDEF01",
      stream_base: "http://127.0.0.1:11470/stream",
      files: [
        { idx: 0, name: "Show.S01E01.mkv", length: 900 },
        { idx: 1, name: "Show.S01E02.mkv", length: 900 },
      ],
    });
    const ac = new AbortController();
    mocks.torrentEngineSelect.mockImplementation(async () => {
      ac.abort();
    });
    const res = await resolveStream(batch, [], ac.signal, true, true, { season: 1, episode: 2, absolute: null });
    expect(res.ok).toBe(false);
    expect(mocks.torrentEngineRemove).toHaveBeenCalledWith(
      "ABCDEF0123456789ABCDEF0123456789ABCDEF01",
      false,
    );
  });
});

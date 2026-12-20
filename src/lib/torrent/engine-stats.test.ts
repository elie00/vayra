import { describe, expect, it, vi } from "vitest";
import { fetchEngineStats, parseEngineStats } from "./engine-stats";
import { torrentEngineStats, type TorrentEngineStats } from "./local-engine";

vi.mock("./local-engine", async (importOriginal) => ({
  ...await importOriginal<typeof import("./local-engine")>(),
  torrentEngineStats: vi.fn(),
}));

it("counts the file being played, even if another episode in the same torrent is downloading", async () => {
  const hash = "0123456789abcdef0123456789abcdef01234567";
  const url = `http://127.0.0.1:51801/stream/${hash}/2`;
  const engine = vi.mocked(torrentEngineStats);
  for (const streamProgress of [0, 112, 700]) {
    engine.mockResolvedValueOnce({
      downloaded: 3000, streamLen: 700, streamProgress, finished: false,
    } as TorrentEngineStats);
    const result = await fetchEngineStats(hash, -1, null, undefined, url);
    expect(engine).toHaveBeenLastCalledWith(hash, 2);
    expect(result).toMatchObject({
      kind: "ok", stats: { downloaded: streamProgress, streamLen: 700, finished: streamProgress === 700 },
    });
  }
});

describe("parseEngineStats peer counters", () => {
  it("keeps a reported zero, which means no peer was found", () => {
    const s = parseEngineStats({ peers: 0, peersSeen: 0, peersDead: 0 }, null);
    expect(s.peersSeen).toBe(0);
    expect(s.peersDead).toBe(0);
  });

  it("reads the built-in engine's counters", () => {
    const s = parseEngineStats({ peers: 0, peersSeen: 42, peersDead: 7, peersTrying: 3, finished: true }, null);
    expect(s.peersSeen).toBe(42);
    expect(s.peersDead).toBe(7);
    expect(s.peersTrying).toBe(3);
    expect(s.finished).toBe(true);
  });

  it("leaves them unknown for an engine that does not send them (Stremio server)", () => {
    const s = parseEngineStats({ peers: 3, downloadSpeed: 1024 }, null);
    expect(s.peersSeen).toBeNull();
    expect(s.peersDead).toBeNull();
    expect(s.peersTrying).toBeNull();
  });
});

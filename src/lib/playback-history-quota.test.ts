// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { readPlayback, savePlayback } from "./playback-history";
import { freeStorageSpace, setItemWithRecovery } from "./storage-recovery";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

const id = "tmdb:tv:1398";
const original = { infoHash: "a".repeat(40), fileIdx: 1, resolution: "1080p" };
const full = () => { throw new DOMException("full", "QuotaExceededError"); };

it("keeps the previous episode source if even the replacement cannot fit", () => {
  savePlayback(id, original, 1, 1);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(full);
  savePlayback(id, { ...original, infoHash: "b".repeat(40) }, 1, 1);
  expect(readPlayback(id, 1, 1)).toMatchObject(original);
});

it("reclaims shelves rather than the last source when WebKit is full", () => {
  savePlayback(id, original, 1, 1);
  localStorage.setItem("vayra.anime.shelves.v1", "cache");
  const originalSet = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (this.getItem("vayra.anime.shelves.v1")) full();
    originalSet.call(this, key, value);
  });
  expect(setItemWithRecovery("vayra.luma.v1.example", "{}")).toBe(true);
  freeStorageSpace();
  expect(readPlayback(id, 1, 1)).toMatchObject(original);
});

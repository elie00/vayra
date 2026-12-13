// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScoredStream } from "@/lib/streams/types";
import { StremioLayout } from "./stremio-layout";

const mockSetView = vi.fn();
let mockFullStreamDescription = false;

vi.mock("@/lib/i18n", () => ({
  t: (key: string, vars?: Record<string, unknown>) =>
    key.replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? "")),
  useT: () => (key: string, vars?: Record<string, unknown>) =>
    key.replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? "")),
}));

vi.mock("@/lib/view", () => ({
  useView: () => ({ setView: mockSetView, goBack: vi.fn(), openSettings: vi.fn() }),
}));

vi.mock("@/lib/streams/probe-tracks", () => ({
  getCachedProbedTracks: () => null,
  probeStreamTracks: vi.fn().mockResolvedValue({ ok: false, reason: "p2p-unprobed" }),
  formatAudioTrack: () => "",
  formatSubtitleTrack: () => "",
}));

vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: {
      customStreamFilters: [],
      showQualityBadge: true,
      showDubBadge: true,
      fullStreamDescription: mockFullStreamDescription,
      preferredLanguages: ["French", "English"],
      uiLanguage: "fr",
    },
    update: vi.fn(),
  }),
}));

function makeStream(overrides: Partial<ScoredStream> = {}): ScoredStream {
  return {
    addonId: "com.stremio.torrentio.addon",
    addonName: "Torrentio",
    infoHash: "abcdef1234567890abcdef1234567890abcdef12",
    parsedTitle: "Nocturne",
    episodeTitle: null,
    resolution: "1080p",
    hdrFormat: null,
    codec: "HEVC",
    source: "WEB-DL",
    audio: { codec: "DD+", channels: 6 },
    audioLanguages: ["French", "English"],
    size: Math.round(4.5 * 1024 ** 3),
    seeders: 81,
    cached: {},
    inLibrary: {},
    container: "mkv",
    releaseGroup: "FLUX",
    releaseGroupNormalized: "FLUX",
    remux: false,
    edition: null,
    year: 2020,
    yearRange: null,
    season: null,
    episode: null,
    seasonPack: false,
    discIndex: null,
    repackIteration: 0,
    proper: false,
    hardcoded: false,
    animeHash: null,
    scamScore: 0,
    score: 120,
    reasons: [{ signal: "language-match", delta: 30 }],
    tier: "1080p",
    ...overrides,
  };
}

let mountedRoot: Root | null = null;
let mountedHost: HTMLDivElement | null = null;

function renderLayout(
  streams: ScoredStream[],
  props: Partial<React.ComponentProps<typeof StremioLayout>> = {},
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onPlay = vi.fn();
  act(() => {
    root.render(
      <StremioLayout
        streams={streams}
        addons={[]}
        pipelineDone
        loadingAddonCount={0}
        failedStreams={new Map()}
        preserveOrder
        onPlay={onPlay}
        {...props}
      />,
    );
  });
  mountedRoot = root;
  mountedHost = host;
  return { host, onPlay };
}

afterEach(() => {
  if (mountedRoot) {
    act(() => mountedRoot?.unmount());
    mountedRoot = null;
  }
  if (mountedHost) {
    mountedHost.remove();
    mountedHost = null;
  }
  mockFullStreamDescription = false;
  mockSetView.mockReset();
  vi.unstubAllGlobals();
});

describe("StremioLayout redesigned picker", () => {
  it("renders Best choice card, quality-grouped compact rows, addon error banner, and external links strip", () => {
    const best4k = makeStream({
      infoHash: "1111111111111111111111111111111111111111",
      resolution: "4K",
      hdrFormat: "DV",
      audio: { codec: "Atmos", channels: 8 },
      title:
        "Nocturne.2020.2160p.WEB-DL.DV.Atmos.x265-FLUX.mkv\n👤 142 💾 12.40 GB ⚙️ 1337x\n🇫🇷/🇬🇧/🇪🇸/🇩🇪/🇮🇹/🇵🇹/🇯🇵/🇰🇷",
      size: Math.round(12.4 * 1024 ** 3),
      seeders: 142,
      score: 200,
    });
    const second1080 = makeStream({
      infoHash: "2222222222222222222222222222222222222222",
      resolution: "1080p",
      title: "Nocturne.2020.1080p.WEB-DL.DDP5.1.H265.mkv\n👤 34 💾 4.20 GB ⚙️ YTS\n🇫🇷/🇬🇧",
      size: Math.round(4.2 * 1024 ** 3),
      seeders: 34,
      score: 140,
    });
    const third720 = makeStream({
      infoHash: "3333333333333333333333333333333333333333",
      resolution: "720p",
      title: "Nocturne.2020.720p.WEBRip.mkv\n👤 6 💾 1.50 GB ⚙️ RARBG",
      size: Math.round(1.5 * 1024 ** 3),
      seeders: 6,
      score: 90,
    });
    const orionErr = makeStream({
      addonId: "com.orionoid.stremio",
      addonName: "Orion",
      infoHash: undefined,
      url: undefined,
      size: null,
      seeders: null,
      name: "Orion",
      title: "⚠️ ERROR! Invalid user API key",
    });
    const peario = makeStream({
      addonId: "com.peario.addon",
      addonName: "Peario",
      infoHash: undefined,
      url: undefined,
      externalUrl: "https://peario.xyz/watch/123",
      size: null,
      seeders: null,
      name: "Peario",
      title: "Watch together on Peario",
    });

    const { host, onPlay } = renderLayout([best4k, second1080, third720, orionErr, peario]);
    const text = host.textContent ?? "";

    // 1. Best choice (Cinema) card at top + human-readable speed badge
    const bestSection = host.querySelector('section[aria-label="Best choice"]');
    expect(bestSection).not.toBeNull();
    expect(bestSection?.textContent).toContain("Cinema");
    expect(bestSection?.textContent).toContain("4K");
    expect(bestSection?.textContent).toContain("DV");
    expect(bestSection?.textContent).toContain("Atmos");
    expect(bestSection?.textContent).toContain("Fast speed");

    // 1b. Secondary Smart picks (Smooth & fast + Compact)
    const smartSection = host.querySelector('section[aria-label="Smart picks"]');
    expect(smartSection).not.toBeNull();
    expect(smartSection?.textContent).toContain("Smooth & fast");
    expect(smartSection?.textContent).toContain("Steady speed");
    expect(smartSection?.textContent).toContain("Compact");

    // 2. Full quality-grouped list starts collapsed behind All sources (2)
    expect(host.querySelector('section[aria-label="1080p"]')).toBeNull();
    const allSourcesBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("All sources (2)"),
    );
    expect(allSourcesBtn).toBeDefined();
    act(() => {
      allSourcesBtn?.click();
    });

    const section1080 = host.querySelector('section[aria-label="1080p"]');
    const section720 = host.querySelector('section[aria-label="720p"]');
    expect(section1080).not.toBeNull();
    expect(section720).not.toBeNull();

    // Clicking the compact 1080p row triggers onPlay with that stream
    const rowButton = section1080?.querySelector("button");
    expect(rowButton).not.toBeNull();
    act(() => {
      rowButton?.click();
    });
    expect(onPlay).toHaveBeenCalledWith(second1080);

    // 3. Languages rendered as ISO codes without raw flag emojis
    expect(bestSection?.textContent).toContain("FR · EN");
    expect(text).not.toContain("🇫🇷");
    expect(text).not.toContain("🇬🇧");

    // 4. Addon error banner separated (no Play button, has Manage addons action)
    const errorBanner = host.querySelector('[role="status"]');
    expect(errorBanner?.textContent).toContain("Orion");
    expect(errorBanner?.textContent).toContain("Invalid user API key");
    expect(errorBanner?.textContent).not.toContain("Play");
    const manageBtn = errorBanner?.querySelector("button");
    act(() => {
      manageBtn?.click();
    });
    expect(mockSetView).toHaveBeenCalledWith("addons");

    // 5. External links strip at bottom
    const externalSection = host.querySelector('section[aria-label="Open elsewhere"]');
    expect(externalSection?.textContent).toContain("Peario");
    const pearioBtn = externalSection?.querySelector("button");
    act(() => {
      pearioBtn?.click();
    });
    expect(onPlay).toHaveBeenCalledWith(peario);
  });

  it("keeps raw description out of card surface and opens unified inspect panel on click", async () => {
    mockFullStreamDescription = true;
    const s1 = makeStream({
      addonName: "Torrentio",
      title: "RAW_MULTI_LINE_TITLE\nSecond raw line",
      reasons: [{ signal: "language-match", delta: 25 }],
    });
    const { host } = renderLayout([s1]);

    expect(host.textContent).not.toContain("RAW_MULTI_LINE_TITLE");
    expect(host.textContent).not.toContain("Second raw line");
    expect(host.textContent).not.toContain("Torrentio");

    const inspectBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Inspect tracks"]');
    expect(inspectBtn?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => {
      inspectBtn?.click();
    });
    expect(inspectBtn?.getAttribute("aria-expanded")).toBe("true");
    expect(host.textContent).toContain("Track inspector");
    expect(host.textContent).toContain("Torrentio");
    expect(host.textContent).toContain("RAW_MULTI_LINE_TITLE");
    expect(host.textContent).toContain("Second raw line");
  });

  it("deduplicates matching infoHashes and collapses large quality groups behind Show N more sources", () => {
    const best = makeStream({
      infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      resolution: "4K",
      score: 300,
    });
    const duplicateBestLowerScore = makeStream({
      infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      addonName: "Comet",
      resolution: "4K",
      score: 120,
    });
    const extra4k = Array.from({ length: 7 }, (_, i) =>
      makeStream({
        infoHash: `${i + 1}`.repeat(40),
        resolution: "4K",
        score: 200 - i,
      }),
    );

    const { host } = renderLayout([best, duplicateBestLowerScore, ...extra4k]);
    const allSourcesBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("All sources (7)"),
    );
    expect(allSourcesBtn).toBeDefined();
    act(() => {
      allSourcesBtn?.click();
    });
    const section4k = host.querySelector('section[aria-label="4K"]');
    expect(section4k).not.toBeNull();
    // 7 distinct 4K alternatives (duplicate dropped): 5 shown initially behind Show 2 more sources.
    expect(section4k?.textContent).toContain("7");
    expect(section4k?.textContent).toContain("Show 2 more sources");

    const toggleBtn = [...(section4k?.querySelectorAll("button") ?? [])].find((b) =>
      b.textContent?.includes("Show 2 more sources"),
    );
    expect(toggleBtn).toBeDefined();
    act(() => {
      toggleBtn?.click();
    });
    expect(section4k?.textContent).toContain("Show less");
  });

  it("shows backup mirror count inside Track inspector when clones collapse", async () => {
    const torrentio = makeStream({
      addonName: "Torrentio",
      infoHash: "dddddddddddddddddddddddddddddddddddddddd",
      title: "Dune.2024.2160p.WEB-DL.x265-FLUX.mkv",
      resolution: "4K",
      score: 240,
    });
    const cometClone = makeStream({
      addonName: "Comet",
      infoHash: "dddddddddddddddddddddddddddddddddddddddd",
      title: "Dune.2024.2160p.WEB-DL.x265-FLUX.mkv",
      resolution: "4K",
      score: 180,
    });
    const { host } = renderLayout([torrentio, cometClone]);
    expect(host.textContent).not.toContain("All sources");
    const inspectBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Inspect tracks"]');
    await act(async () => {
      inspectBtn?.click();
    });
    expect(host.textContent).toContain("1 backup mirrors available");
  });
});

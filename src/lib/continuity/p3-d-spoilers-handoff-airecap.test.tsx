// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { redactWebhookSpoilers } from "@/lib/webhook-engine";
import { parseSpoilerText, SpoilerText } from "@/components/spoiler-text";
import { buildAiRecapPrompt, buildSpoilerFreeRecap, generateAiSpoilerFreeRecap } from "@/lib/continuity";
import { NO_LINK, setLinkStatus } from "@/lib/connect/link";
import { readResumeMs } from "@/lib/resume";
import { invoke } from "@tauri-apps/api/core";

const mockOpenPicker = vi.fn();
const mockOpenPlayer = vi.fn();
const mockOpenMeta = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => undefined),
}));
vi.mock("@/lib/view", () => ({
  useView: () => ({
    openPicker: mockOpenPicker,
    openPlayer: mockOpenPlayer,
    openMeta: mockOpenMeta,
  }),
}));
vi.mock("@/lib/i18n", () => ({
  useT: () => (key: string, vars?: Record<string, string | number>) => {
    let out = key;
    for (const [k, v] of Object.entries(vars ?? {})) out = out.replaceAll(`{${k}}`, String(v));
    return out;
  },
}));

import { SessionHandoffBanner } from "@/components/session-handoff-banner";

const mockedInvoke = vi.mocked(invoke);
let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  setLinkStatus(NO_LINK);
  mockedInvoke.mockClear();
  mockOpenPicker.mockClear();
  mockOpenPlayer.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  host?.remove();
  host = null;
  setLinkStatus(NO_LINK);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("P3-D: Global anti-spoiler webhooks & Watch Party chat", () => {
  it("redacts episode titles and overviews from outgoing webhook items when hideSpoilers is true", () => {
    const items = [
      {
        id: "tv:1398:s1e5",
        type: "tv" as const,
        name: "The Sopranos S1E5 — College (Tony kills Febby)",
        poster: null,
        background: null,
        releaseDate: "2026-12-22",
        isAnime: false,
        overview: "Major spoiler synopsis of episode 5.",
        voteAverage: 9.1,
      },
    ];

    const redacted = redactWebhookSpoilers(items, true);
    expect(redacted[0].overview).toBe("");
    expect(redacted[0].name).toBe("The Sopranos S1E5");
    expect(redacted[0].name).not.toContain("Febby");

    const raw = redactWebhookSpoilers(items, false);
    expect(raw[0].overview).toContain("Major spoiler");
  });

  it("parses and masks ||spoiler|| spans in chat until explicitly clicked", async () => {
    expect(parseSpoilerText("Watch out ||Tony survives|| next!")).toEqual([
      { kind: "text", value: "Watch out " },
      { kind: "spoiler", value: "Tony survives" },
      { kind: "text", value: " next!" },
    ]);

    await act(async () => {
      root!.render(<SpoilerText text="Careful: ||secret twist|| ahead" />);
    });

    const btn = host!.querySelector("button")!;
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(btn.getAttribute("aria-label")).toBe("Reveal spoiler");
    await act(async () => {
      btn.click();
    });
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.getAttribute("aria-label")).toBe("secret twist");
  });
});

describe("P3-D: Proactive SessionHandoffBanner", () => {
  it("surfaces remote MacBook playback and hands off locally at exact timestamp", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    setLinkStatus({
      mac: { name: "Eybo MacBook", address: "192.168.1.20:41234" },
      connected: true,
      state: {
        status: "playing",
        positionSec: 1394,
        durationSec: 3600,
        rate: 1,
        volume: 0.8,
        muted: false,
        title: "The Sopranos",
        meta: { id: "tt0141842", type: "series", name: "The Sopranos" },
        episode: { season: 1, episode: 1 },
        at: Date.now(),
      },
    });

    await act(async () => {
      root!.render(<SessionHandoffBanner />);
    });

    expect(host!.textContent).toContain("Playing on Eybo MacBook");
    expect(host!.textContent).toContain("The Sopranos");
    expect(host!.textContent).toContain("S1 E1");

    const continueBtn = Array.from(host!.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Continue here"),
    )!;
    await act(async () => {
      continueBtn.click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockedInvoke).toHaveBeenCalledWith("connect_link_send", {
      message: { type: "command", action: "pause" },
    });
    expect(readResumeMs("tt0141842", 1, 1)).toBe(0);
    expect(mockOpenPicker).toHaveBeenCalledWith(
      expect.objectContaining({ id: "tt0141842" }),
      { season: 1, episode: 1 },
      { autoPlay: true, resume: true, handoffSec: 1394 },
    );
  });
});

describe("P3-D: AI-enhanced strictly spoiler-free narrative recap", () => {
  it("feeds ONLY pre-filtered watched episodes into the AI prompt and returns the 30s recap", async () => {
    const recap = buildSpoilerFreeRecap({
      seriesName: "The Sopranos",
      episodes: [
        { season: 1, episode: 1, name: "Pilot", overview: "Tony visits Dr. Melfi." },
        { season: 1, episode: 2, name: "46 Long", overview: "Brendan hijacks a truck." },
        { season: 1, episode: 3, name: "Future", overview: "UNSEEN SPOILER TWIST." },
      ],
      cast: [{ name: "James Gandolfini", character: "Tony Soprano" }],
      isEpisodeWatched: (s, e) => s === 1 && e <= 2,
      currentEpisode: { season: 1, episode: 3 },
    });

    const prompt = buildAiRecapPrompt(recap, "fr");
    expect(prompt.user).toContain("Tony visits Dr. Melfi.");
    expect(prompt.user).not.toContain("UNSEEN SPOILER TWIST");

    const fakeFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "Tony consulte le Dr Melfi tandis que Brendan défie Junior." } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    ) as unknown as typeof fetch;

    const text = await generateAiSpoilerFreeRecap(recap, {
      apiKey: "test-key",
      model: "openai/gpt-4o-mini",
      language: "fr",
      fetcher: fakeFetch,
    });
    expect(text).toContain("Dr Melfi");
    expect(fakeFetch).toHaveBeenCalledTimes(1);
  });
});

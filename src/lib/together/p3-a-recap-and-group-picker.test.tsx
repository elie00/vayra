// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Meta } from "@/lib/cinemeta";
import { buildSpoilerFreeRecap } from "@/lib/continuity";
import { NarrativeRecapModal } from "@/components/narrative-recap-modal";
import { pickGroupRecommendations, type GroupCandidateInput, type ParticipantTaste } from "./group-picker";

const mockOpenMeta = vi.fn();
vi.mock("@/lib/view", () => ({
  useView: () => ({ openMeta: mockOpenMeta }),
}));
vi.mock("@/lib/settings", () => ({
  useSettings: () => ({ settings: { tmdbKey: "" } }),
}));
vi.mock("@/lib/i18n", () => ({
  useT: () => (key: string, vars?: Record<string, string | number>) => {
    let out = key;
    for (const [k, v] of Object.entries(vars ?? {})) out = out.replaceAll(`{${k}}`, String(v));
    return out;
  },
}));

import { GroupPickerModal } from "@/components/together/group-picker-modal";

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

function mkMeta(
  id: string,
  name: string,
  genres: string[],
  runtime?: string,
  originalLanguage = "en",
  imdbRating = "8.0",
): Meta {
  return {
    id,
    type: "movie",
    name,
    genres,
    runtime,
    originalLanguage,
    imdbRating,
  };
}

describe("P3-A: Spoiler-free narrative recap", () => {
  const episodes = [
    {
      season: 1,
      episode: 1,
      name: "The Sopranos",
      overview: "Tony meets Dr. Melfi after a panic attack.",
      guestStars: [{ name: "Lorraine Bracco", character: "Dr. Melfi" }],
    },
    {
      season: 1,
      episode: 2,
      name: "46 Long",
      overview: "Brendan hijacks a truck against Junior's orders.",
      guestStars: [{ name: "Anthony DeSando", character: "Brendan Filone" }],
    },
    {
      season: 1,
      episode: 3,
      name: "Denial, Anger, Acceptance",
      overview: "Current episode twist that must NEVER be spoiled.",
      guestStars: [{ name: "Secret S1E3 Guest", character: "Future Twist" }],
    },
    {
      season: 1,
      episode: 4,
      name: "Meadowlands",
      overview: "Future episode plot that must NEVER leak.",
      guestStars: [{ name: "Secret S1E4 Guest", character: "Major Spoiler" }],
    },
  ];

  it("strictly excludes the current unfinished episode, future episodes, and unseen guest stars", () => {
    const recap = buildSpoilerFreeRecap({
      seriesName: "The Sopranos",
      episodes,
      cast: [
        { name: "James Gandolfini", character: "Tony Soprano" },
        { name: "Edie Falco", character: "Carmela Soprano" },
      ],
      isEpisodeWatched: (s, e) => s === 1 && e <= 2,
      currentEpisode: { season: 1, episode: 3, positionSec: 1394 },
    });

    expect(recap.watchedCount).toBe(2);
    expect(recap.lastWatchedCode).toBe("S1 E2");
    expect(recap.episodes.map((e) => e.code)).toEqual(["S1 E1", "S1 E2"]);
    expect(JSON.stringify(recap)).not.toContain("Current episode twist");
    expect(JSON.stringify(recap)).not.toContain("Future episode plot");
    expect(JSON.stringify(recap)).not.toContain("Secret S1E3 Guest");
    expect(JSON.stringify(recap)).not.toContain("Secret S1E4 Guest");
    expect(recap.characters.some((c) => c.character === "Tony Soprano")).toBe(true);
    expect(recap.characters.some((c) => c.character === "Brendan Filone")).toBe(true);
    expect(recap.resumeHint).toEqual({
      season: 1,
      episode: 3,
      positionSec: 1394,
      rewindTargetSec: 1349,
    });
  });

  it("does not infer earlier episodes or characters from the cursor alone", () => {
    const recap = buildSpoilerFreeRecap({
      seriesName: "Test", episodes, currentEpisode: { season: 1, episode: 3 },
      cast: [{ name: "Unseen guest" }],
    });
    expect(recap.episodes).toEqual([]);
    expect(recap.characters).toEqual([]);
  });

  it("honors explicit isEpisodeWatched predicate (skipping unwatched earlier episodes)", () => {
    const recap = buildSpoilerFreeRecap({
      seriesName: "The Sopranos",
      episodes,
      currentEpisode: { season: 1, episode: 4 },
      isEpisodeWatched: (s, e) => s === 1 && e === 1,
    });
    expect(recap.episodes.map((e) => e.code)).toEqual(["S1 E1"]);
  });

  it("renders NarrativeRecapModal and lets user rewind 45s or resume directly", async () => {
    const recap = buildSpoilerFreeRecap({
      seriesName: "The Sopranos",
      episodes,
      cast: [{ name: "James Gandolfini", character: "Tony Soprano" }],
      isEpisodeWatched: (s, e) => s === 1 && e <= 2,
      currentEpisode: { season: 1, episode: 3, positionSec: 900 },
    });
    const onClose = vi.fn();
    const onResume = vi.fn();
    await act(async () => {
      root!.render(<NarrativeRecapModal recap={recap} onClose={onClose} onResume={onResume} />);
    });

    const text = host!.textContent ?? "";
    expect(text).toContain("The Sopranos");
    expect(text).toContain("S1 E1");
    expect(text).toContain("S1 E2");
    expect(text).not.toContain("S1 E3");
    expect(text).toContain("Tony Soprano");

    const rewindBtn = Array.from(host!.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Rewind 45s"),
    );
    expect(rewindBtn).toBeTruthy();
    await act(async () => {
      rewindBtn!.click();
    });
    expect(onResume).toHaveBeenCalledWith(45);
    expect(onClose).toHaveBeenCalled();
  });
});

describe("P3-A: Blind group consensus picker ('What should we watch together?')", () => {
  const catalog: GroupCandidateInput[] = [
    { meta: mkMeta("tt1", "Shutter Island", ["Thriller", "Mystery"], "138 min", "en", "8.2") },
    { meta: mkMeta("tt2", "Parasite", ["Thriller", "Drama"], "132 min", "ko", "8.5") },
    { meta: mkMeta("tt3", "Knives Out", ["Mystery", "Comedy"], "110 min", "en", "7.9") },
    { meta: mkMeta("tt4", "Hereditary", ["Horror", "Thriller"], "127 min", "en", "7.3") },
    { meta: mkMeta("tt5", "Grand Budapest Hotel", ["Comedy", "Drama"], "99 min", "en", "8.1") },
    { meta: mkMeta("tt6", "Clue", ["Mystery", "Comedy"], "94 min", "en", "7.3") },
  ];

  it("enforces union of private vetoes and tightest time budget without disclosing refusals", () => {
    const participants: ParticipantTaste[] = [
      {
        id: "alice",
        name: "Alice",
        likedGenres: ["Thriller", "Mystery"],
        excludedGenres: ["Horror"],
        maxMinutes: 120,
        preferredLanguages: ["en"],
      },
      {
        id: "bob",
        name: "Bob",
        likedGenres: ["Comedy", "Mystery"],
        excludedIds: ["tt6"], // Private refusal of Clue
        maxMinutes: 115,
        preferredLanguages: ["en"],
      },
    ];

    const result = pickGroupRecommendations(participants, catalog, { limit: 3 });

    expect(result.effectiveMaxMinutes).toBe(115);
    expect(result.participantCount).toBe(2);
    const ids = result.picks.map((p) => p.meta.id);
    expect(ids).not.toContain("tt1");
    expect(ids).not.toContain("tt4");
    expect(ids).not.toContain("tt6");
    // tt3 (Mystery + Comedy, 110 min, satisfies BOTH Alice & Bob) must rank #1 over tt5 (only Bob).
    expect(ids[0]).toBe("tt3");
    // Output structure never exposes excludedGenres, excludedIds, or who vetoed anything.
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("Horror");
    expect(serialized).not.toContain("tt6");
    expect(serialized).not.toContain("alice");
    expect(serialized).not.toContain("bob");
  });

  it("respects unwatchedOnly when any participant requests unseen titles", () => {
    const withWatched: GroupCandidateInput[] = [
      { meta: mkMeta("tt3", "Knives Out", ["Mystery", "Comedy"], "110 min"), watchedByIds: ["alice"] },
      { meta: mkMeta("tt5", "Grand Budapest Hotel", ["Comedy", "Drama"], "99 min"), watchedByIds: [] },
    ];
    const result = pickGroupRecommendations(
      [
        { id: "alice", name: "Alice", likedGenres: ["Comedy"], unwatchedOnly: true },
        { id: "bob", name: "Bob", likedGenres: ["Comedy"] },
      ],
      withWatched,
    );
    expect(result.picks.map((p) => p.meta.id)).toEqual(["tt5"]);
  });

  it("clears private selections between viewers in GroupPickerModal and opens selected pick", async () => {
    mockOpenMeta.mockClear();
    const onClose = vi.fn();
    await act(async () => {
      root!.render(<GroupPickerModal onClose={onClose} initialCatalog={catalog} />);
    });

    const input = host!.querySelector<HTMLInputElement>('input[type="text"]')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(input, "Alice");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const buttonsByText = (label: string) =>
      Array.from(host!.querySelectorAll("button")).filter((b) => b.textContent?.trim() === label);

    const comedyButtons = buttonsByText("Comedy");
    const horrorButtons = buttonsByText("Horror");
    const under2h = buttonsByText("Under 2 hours")[0];
    const saveNext = Array.from(host!.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save & add next viewer"),
    )!;

    await act(async () => {
      comedyButtons[0].click(); // Liked Comedy
      horrorButtons[1].click(); // Private exclusion Horror
      under2h.click();
    });
    await act(async () => {
      saveNext.click();
    });

    // Private selections must immediately reset before the next viewer takes the device.
    expect(host!.textContent).toContain("Alice");
    expect(buttonsByText("Horror")[1].getAttribute("aria-pressed")).toBe("false");
    expect(buttonsByText("Comedy")[0].getAttribute("aria-pressed")).toBe("false");

    const mysteryButtons = buttonsByText("Mystery");
    const findBtn = Array.from(host!.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Find 3 shared picks"),
    )!;
    await act(async () => {
      mysteryButtons[0].click();
    });
    await act(async () => {
      findBtn.click();
    });

    expect(host!.textContent).toContain("Knives Out");
    expect(host!.textContent).not.toContain("Hereditary");

    const knivesBtn = Array.from(host!.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Knives Out"),
    )!;
    await act(async () => {
      knivesBtn.click();
    });
    expect(mockOpenMeta).toHaveBeenCalledWith(expect.objectContaining({ id: "tt3" }));
    expect(onClose).toHaveBeenCalled();
  });
});

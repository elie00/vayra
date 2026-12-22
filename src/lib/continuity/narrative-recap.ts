export type RecapEpisodeInput = {
  season: number;
  episode: number;
  name?: string;
  overview?: string;
  guestStars?: Array<{ name: string; character?: string }>;
};

export type RecapCharacter = {
  name: string;
  character?: string;
  profile?: string;
};

export type RecapEpisodeSummary = {
  season: number;
  episode: number;
  code: string;
  name: string;
  overview: string;
};

export type SpoilerFreeRecap = {
  seriesName: string;
  watchedCount: number;
  lastWatchedCode: string | null;
  episodes: RecapEpisodeSummary[];
  characters: RecapCharacter[];
  resumeHint?: {
    season: number;
    episode: number;
    positionSec: number;
    rewindTargetSec: number;
  };
};

function compareEp(a: { season: number; episode: number }, b: { season: number; episode: number }): number {
  return a.season !== b.season ? a.season - b.season : a.episode - b.episode;
}

function epCode(season: number, episode: number): string {
  return `S${season} E${episode}`;
}

/**
 * Builds a strictly spoiler-free narrative recap bounded to episodes the viewer
 * has ALREADY watched. Never includes the current unfinished episode's synopsis,
 * any future episode, or guest characters introduced in unseen episodes.
 */
export function buildSpoilerFreeRecap(input: {
  seriesName: string;
  episodes: readonly RecapEpisodeInput[];
  cast?: readonly RecapCharacter[];
  /** Current episode being watched or about to be resumed (excluded from recap to avoid mid-episode spoilers). */
  currentEpisode?: { season: number; episode: number; positionSec?: number } | null;
  /** Optional explicit watched predicate (e.g. manual/tracker watched state). */
  isEpisodeWatched?: (season: number, episode: number) => boolean;
  /** Maximum recent watched episodes to include (default 3). */
  maxEpisodes?: number;
  /** Maximum main/recurring characters to show (default 6). */
  maxCharacters?: number;
}): SpoilerFreeRecap {
  const maxEpisodes = Math.max(1, Math.min(8, input.maxEpisodes ?? 3));
  const maxCharacters = Math.max(1, Math.min(12, input.maxCharacters ?? 6));
  const cur = input.currentEpisode ?? null;

  const sorted = [...input.episodes]
    .filter((ep) => ep.season >= 1 && ep.episode >= 1)
    .sort(compareEp);

  const safeWatched = sorted.filter((ep) => {
    // Hard anti-spoiler boundary: never include current in-progress or later episodes.
    if (cur && compareEp(ep, cur) >= 0) return false;
    if (input.isEpisodeWatched) {
      return input.isEpisodeWatched(ep.season, ep.episode);
    }
    // When no explicit watched set is provided, only episodes strictly before `cur` qualify.
    return cur != null;
  });

  const recent = safeWatched.slice(-maxEpisodes);
  const summaries: RecapEpisodeSummary[] = recent.map((ep) => ({
    season: ep.season,
    episode: ep.episode,
    code: epCode(ep.season, ep.episode),
    name: ep.name?.trim() || epCode(ep.season, ep.episode),
    overview: ep.overview?.trim() || "",
  }));

  const seenChar = new Set<string>();
  const characters: RecapCharacter[] = [];
  for (const member of input.cast ?? []) {
    const clean = member.name?.trim();
    if (!clean || seenChar.has(clean.toLowerCase())) continue;
    seenChar.add(clean.toLowerCase());
    characters.push({
      name: clean,
      character: member.character?.trim() || undefined,
      profile: member.profile,
    });
    if (characters.length >= maxCharacters) break;
  }

  // Only include guest characters from episodes the viewer has already watched.
  if (characters.length < maxCharacters) {
    for (let i = recent.length - 1; i >= 0 && characters.length < maxCharacters; i -= 1) {
      for (const guest of recent[i].guestStars ?? []) {
        const clean = guest.name?.trim();
        if (!clean || seenChar.has(clean.toLowerCase())) continue;
        seenChar.add(clean.toLowerCase());
        characters.push({
          name: clean,
          character: guest.character?.trim() || undefined,
        });
        if (characters.length >= maxCharacters) break;
      }
    }
  }

  const last = safeWatched[safeWatched.length - 1] ?? null;
  const resumeHint =
    cur && cur.positionSec != null && cur.positionSec > 5
      ? {
          season: cur.season,
          episode: cur.episode,
          positionSec: Math.floor(cur.positionSec),
          rewindTargetSec: Math.max(0, Math.floor(cur.positionSec - 45)),
        }
      : undefined;

  return {
    seriesName: input.seriesName,
    watchedCount: safeWatched.length,
    lastWatchedCode: last ? epCode(last.season, last.episode) : null,
    episodes: summaries,
    characters,
    resumeHint,
  };
}

/**
 * Builds a strictly spoiler-bounded prompt from an already-filtered
 * `SpoilerFreeRecap` (which excludes the current unfinished episode, all future
 * episodes, and unseen guest stars).
 */
export function buildAiRecapPrompt(recap: SpoilerFreeRecap, language = "fr"): {
  system: string;
  user: string;
} {
  const episodeLines = recap.episodes
    .map((ep) => `- ${ep.code} (${ep.name}): ${ep.overview || "No summary provided."}`)
    .join("\n");
  const castLines = recap.characters
    .map((c) => (c.character ? `${c.character} (${c.name})` : c.name))
    .join(", ");

  const system =
    `You are a strictly spoiler-free TV recap assistant. Write a concise 30-second recap (3 to 5 crisp sentences) in language "${language}" using ONLY the already-watched episode facts supplied below. NEVER mention, hint at, or speculate about any later episodes, future deaths, twists, or characters not listed below.`;
  const user = [
    `Series: ${recap.seriesName}`,
    `Last watched episode: ${recap.lastWatchedCode ?? "Unknown"}`,
    `Already-watched episodes:\n${episodeLines}`,
    castLines ? `Key characters already introduced: ${castLines}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  return { system, user };
}

export async function generateAiSpoilerFreeRecap(
  recap: SpoilerFreeRecap,
  opts: {
    apiKey: string;
    model: string;
    language?: string;
    fetcher?: typeof fetch;
  },
): Promise<string | null> {
  const key = opts.apiKey.trim();
  if (!key || recap.episodes.length === 0) return null;
  const { DEFAULT_AI_MODEL, migrateModelId, providerForModel } = await import("@/lib/ai-models");
  const isGroq = providerForModel(opts.model) === "groq";
  const url = isGroq
    ? "https://api.groq.com/openai/v1/chat/completions"
    : "https://openrouter.ai/api/v1/chat/completions";
  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
  };
  if (!isGroq) {
    headers["HTTP-Referer"] = "https://harbor.site";
    headers["X-Title"] = "VAYRA";
  }
  const { system, user } = buildAiRecapPrompt(recap, opts.language);
  const runFetch = opts.fetcher ?? fetch;
  const res = await runFetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: migrateModelId(opts.model.trim()) || DEFAULT_AI_MODEL,
      temperature: 0.25,
      max_tokens: 240,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content?.trim() ?? "";
  return text.length > 0 ? text : null;
}

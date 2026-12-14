import { useEffect, useState } from "react";
import type { Meta } from "@/lib/cinemeta";
import type { PlayEpisode } from "@/lib/view";
import { buildStreamIds } from "@/lib/streams/stream-ids";

export function useStreamIds(
  meta: Meta,
  episode: PlayEpisode | undefined,
  imdbId: string | null,
  resolvedKitsuId?: string | null,
): string[] | null {
  const [streamIds, setStreamIds] = useState<string[] | null>(null);
  useEffect(() => {
    const out = buildStreamIds(meta.id, episode, imdbId, meta.behaviorHints?.defaultVideoId, resolvedKitsuId);
    setStreamIds(out.length > 0 ? out : null);
  }, [meta.id, meta.behaviorHints?.defaultVideoId, imdbId, episode, resolvedKitsuId]);
  return streamIds;
}

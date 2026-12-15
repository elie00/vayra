import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { useDebridClients } from "@/lib/debrid/registry";
import { useSettings } from "@/lib/settings";
import { buildStreamIds } from "@/lib/streams/stream-ids";
import { buildEpisodePipelineInput, episodePickerHash } from "@/lib/streams/episode-pipeline-input";
import { runPipeline } from "@/lib/streams/pipeline";
import { peekPickerCache, setPickerCache } from "@/lib/picker-cache";
import { useAddons } from "@/views/play-picker/use-addons";
import { stampAddonOrder } from "@/views/play-picker/picker-utils";
import type { Meta } from "@/lib/cinemeta";
import type { PlayEpisode } from "@/lib/view";

export function useSwitcherRefresh(params: {
  meta: Meta;
  episode: PlayEpisode | undefined;
  imdbId: string | null;
  active: boolean;
}) {
  const { meta, episode, imdbId, active } = params;
  const { authKey } = useAuth();
  const { settings } = useSettings();
  const debrids = useDebridClients();
  const { addons } = useAddons(authKey, settings, active);
  const [refreshing, setRefreshing] = useState(false);
  const acRef = useRef<AbortController | null>(null);
  const autoFilledRef = useRef(false);

  useEffect(() => {
    setRefreshing(false);
    return () => {
      autoFilledRef.current = false;
      acRef.current?.abort();
    };
  }, [active, meta.id, episode?.season, episode?.episode]);

  const refresh = useCallback(async () => {
    if (!addons) return;
    const streamIds = buildStreamIds(meta.id, episode, imdbId, meta.behaviorHints?.defaultVideoId);
    if (streamIds.length === 0) return;
    const strictMode = settings.streamFilterLevel === "strict";
    const filterDisabled = settings.streamFilterLevel === "off";
    const configHash = episodePickerHash({ streamIds, addons, debrids, settings, strictMode, filterDisabled });
    acRef.current?.abort();
    const ac = new AbortController();
    acRef.current = ac;
    setRefreshing(true);
    try {
      const input = buildEpisodePipelineInput({
        meta,
        episode,
        imdbId,
        streamIds,
        addons,
        debrids,
        settings,
        strictMode,
        filterDisabled,
      });
      const result = await runPipeline(input, ac.signal, (partial) => {
        if (ac.signal.aborted || partial.picker.all.length === 0) return;
        stampAddonOrder(partial.picker.all, partial.raw.addon);
        setPickerCache(meta, episode, partial, configHash, partial.complete === true);
      });
      if (ac.signal.aborted) return;
      stampAddonOrder(result.picker.all, result.raw.addon);
      setPickerCache(meta, episode, result, configHash, result.complete !== false);
    } catch {
      // keep the existing cache on failure
    } finally {
      if (!ac.signal.aborted) setRefreshing(false);
    }
  }, [addons, debrids, meta, episode, imdbId, settings]);

  useEffect(() => {
    if (!active || autoFilledRef.current || !addons || peekPickerCache(meta, episode)?.complete) return;
    autoFilledRef.current = true;
    void refresh();
  }, [active, addons, meta, episode, refresh]);

  return { addons, refreshing, refresh };
}

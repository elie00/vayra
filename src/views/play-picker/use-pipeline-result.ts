import { useCallback, useEffect, useMemo, useState } from "react";
import type { Addon } from "@/lib/addons";
import type { Meta } from "@/lib/cinemeta";
import { useDebridClients } from "@/lib/debrid/registry";
import { t } from "@/lib/i18n";
import { clearOnePickerCache, getPickerCache, setPickerCache } from "@/lib/picker-cache";
import { useSettings } from "@/lib/settings";
import { buildEpisodePipelineInput, episodePickerHash } from "@/lib/streams/episode-pipeline-input";
import { runPipeline, type PipelineProgress, type PipelineResult } from "@/lib/streams/pipeline";
import { clearAddonStreamCache } from "@/lib/streams/addons";
import type { PlayEpisode } from "@/lib/view";
import { stampAddonOrder } from "./picker-utils";

type Settings = ReturnType<typeof useSettings>["settings"];

export function usePipelineResult({
  meta,
  episode,
  imdbId,
  streamIds,
  idsSettled = true,
  addons,
  debrids,
  settings,
  strictMode,
  filterDisabled,
}: {
  meta: Meta;
  episode: PlayEpisode | undefined;
  imdbId: string | null;
  streamIds: string[] | null;
  idsSettled?: boolean;
  addons: Addon[] | null;
  debrids: ReturnType<typeof useDebridClients>;
  settings: Settings;
  strictMode: boolean;
  filterDisabled: boolean;
}) {
  const [result, setResult] = useState<PipelineResult | null>(null);
  const [resultRunKey, setResultRunKey] = useState<string | null>(null);
  const [doneRunKey, setDoneRunKey] = useState<string | null>(null);
  const [firstResultAt, setFirstResultAt] = useState<number | null>(null);
  const [autoSettleReady, setAutoSettleReady] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [addonProgress, setAddonProgress] = useState<PipelineProgress | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const configHash = useMemo(
    () => episodePickerHash({ streamIds, addons, debrids, settings, strictMode, filterDisabled }),
    [streamIds, addons, debrids, settings, strictMode, filterDisabled],
  );

  const runKey = streamIds?.length && addons !== null
    ? JSON.stringify([meta.id, episode?.season, episode?.episode, configHash, refreshNonce])
    : null;
  const noIds = idsSettled && !streamIds?.length && addons !== null;
  const pipelineDone = noIds || (runKey !== null && doneRunKey === runKey);
  const currentResult = runKey !== null && resultRunKey === runKey ? result : null;

  useEffect(() => {
    if (!streamIds || addons === null || runKey === null) return;
    const cached = getPickerCache(meta, episode, configHash);
    setResolveError(null);
    setAddonProgress(null);
    if (cached?.complete) {
      setResult({ ...cached.result, raw: { addon: [], library: [] } });
      setResultRunKey(runKey);
      setDoneRunKey(runKey);
      setFirstResultAt(performance.now());
      setAutoSettleReady(true);
      return;
    }

    // Interrupted results can still help the player switch sources, but the
    // picker must finish discovery before reusing them for automatic playback.
    const ac = new AbortController();
    setResult(null);
    setResultRunKey(null);
    setDoneRunKey(null);
    setFirstResultAt(null);
    setAutoSettleReady(false);
    runPipeline(
      buildEpisodePipelineInput({
        meta, episode, imdbId, streamIds, addons, debrids, settings, strictMode, filterDisabled,
      }),
      ac.signal,
      (partial, progress) => {
        if (ac.signal.aborted) return;
        if (progress) setAddonProgress(progress);
        if (partial.picker.all.length === 0) return;
        stampAddonOrder(partial.picker.all, partial.raw.addon);
        setResult(partial);
        setResultRunKey(runKey);
        setFirstResultAt((prev) => prev ?? performance.now());
        setPickerCache(meta, episode, partial, configHash, partial.complete === true);
      },
    )
      .then((r) => {
        if (ac.signal.aborted) return;
        stampAddonOrder(r.picker.all, r.raw.addon);
        setResult(r);
        setResultRunKey(runKey);
        setDoneRunKey(runKey);
        setAutoSettleReady(true);
        setPickerCache(meta, episode, r, configHash, r.complete !== false);
      })
      .catch((e) => {
        if (ac.signal.aborted) return;
        setResolveError(e instanceof Error ? e.message : t("Couldn't load streams. Check your addons and connection."));
        setDoneRunKey(runKey);
        setAutoSettleReady(true);
      });
    return () => ac.abort();
  }, [runKey, streamIds, imdbId, addons, debrids, meta, episode, settings, strictMode, filterDisabled, configHash]);

  const refresh = useCallback(() => {
    clearOnePickerCache(meta, episode);
    if (streamIds) clearAddonStreamCache(streamIds);
    setRefreshNonce((n) => n + 1);
  }, [meta, episode, streamIds]);

  return {
    result: currentResult,
    loading: !pipelineDone && !currentResult,
    pipelineDone,
    firstResultAt: currentResult ? firstResultAt : null,
    autoSettleReady: !!currentResult && autoSettleReady,
    resolveError,
    addonProgress,
    refresh,
    setAutoSettleReady,
    setResolveError,
  };
}

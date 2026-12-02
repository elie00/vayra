import { useCallback, useEffect, useMemo, useState } from "react";
import { useT } from "@/lib/i18n";
import type { KitsuEpisode } from "@/lib/providers/kitsu";
import { useEpisodeOrder } from "../series-episodes/use-episode-order";
import type { PickerItem } from "../series-episodes/season-arc-picker";
import { buildAnimeOrder } from "./anime-order-utils";
import { recallAnimeSeasonKey, rememberAnimeSeasonKey } from "@/lib/season-memory";

export type AnimeOrder = {
  items: PickerItem[];
  activeKey: string;
  onSelect: (key: string) => void;
  visibleEpisodes: KitsuEpisode[];
};

export function useAnimeOrder(
  imdbId: string | null,
  metaId: string,
  episodes: KitsuEpisode[],
  provider: "default" | "tmdb" | "tvdb",
  seasonType: string,
  tvdbKey: string,
  preferredSeasonKey?: string,
): AnimeOrder | null {
  const t = useT();
  const ordering = useEpisodeOrder(imdbId, metaId, provider, seasonType, tvdbKey);
  const built = useMemo(
    () => buildAnimeOrder(ordering, episodes, t("Specials")),
    [ordering, episodes, t],
  );
  const [sel, setSel] = useState<string | null>(() => recallAnimeSeasonKey(metaId));
  const [touched, setTouched] = useState<boolean>(() => recallAnimeSeasonKey(metaId) != null);
  useEffect(() => {
    const remembered = recallAnimeSeasonKey(metaId);
    setSel(remembered);
    setTouched(remembered != null);
  }, [metaId]);
  const onSelect = useCallback(
    (key: string) => {
      setSel(key);
      setTouched(true);
      rememberAnimeSeasonKey(metaId, key);
    },
    [metaId],
  );
  if (!built) return null;
  const activeKey =
    touched && built.items.some((i) => i.key === sel)
      ? (sel as string)
      : preferredSeasonKey && built.items.some((i) => i.key === preferredSeasonKey)
        ? preferredSeasonKey
        : built.items[0].key;
  return {
    items: built.items,
    activeKey,
    onSelect,
    visibleEpisodes: built.subsetByKey.get(activeKey) ?? [],
  };
}

import { useEffect, useState } from "react";
import { fetchTvdbProxyImages, type TvdbImageMap } from "@/lib/providers/tvdb-proxy";

export function useTvdbStills({
  kitsuId = null,
  imdbId,
  type,
  enabled,
}: {
  kitsuId?: number | null;
  imdbId: string | null;
  type: string;
  enabled: boolean;
}): TvdbImageMap {
  const [map, setMap] = useState<TvdbImageMap>({});
  useEffect(() => {
    if (!enabled) {
      setMap({});
      return;
    }
    let cancel = false;
    void fetchTvdbProxyImages({ kitsuId, imdb: imdbId, type }).then((m) => {
      if (!cancel) setMap(m);
    });
    return () => {
      cancel = true;
    };
  }, [kitsuId, imdbId, type, enabled]);
  return map;
}

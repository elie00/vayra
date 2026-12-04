import { useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { library } from "@/lib/stremio";
import { fetchWatchlist } from "@/lib/trakt/watchlist";
import { useTrakt } from "@/lib/trakt/provider";
import { fetchWatchlist as fetchSimklWatchlist } from "@/lib/simkl/watchlist";
import { useSimkl } from "@/lib/simkl/provider";
import { setWatchlistSource } from "@/lib/watchlist";

export function WatchlistSync() {
  const { authKey } = useAuth();
  const { isConnected: traktConnected } = useTrakt();
  const { isConnected: simklConnected } = useSimkl();

  useEffect(() => {
    if (!authKey) {
      setWatchlistSource("stremio", []);
      return;
    }
    let cancelled = false;
    library(authKey)
      .then((items) => {
        if (cancelled) return;
        const ids: string[] = [];
        for (const it of items) {
          if (it.removed) continue;
          ids.push(it._id);
        }
        setWatchlistSource("stremio", ids);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authKey]);

  useEffect(() => {
    if (!traktConnected) {
      setWatchlistSource("trakt", []);
      return;
    }
    let cancelled = false;
    fetchWatchlist()
      .then((items) => {
        if (cancelled) return;
        const ids: string[] = [];
        for (const t of items) {
          if (t.ids.imdb) ids.push(t.ids.imdb);
          if (t.ids.tmdb) {
            ids.push(t.type === "movie" ? `tmdb:movie:${t.ids.tmdb}` : `tmdb:tv:${t.ids.tmdb}`);
          }
        }
        setWatchlistSource("trakt", ids);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [traktConnected]);

  useEffect(() => {
    if (!simklConnected) {
      setWatchlistSource("simkl", []);
      return;
    }
    let cancelled = false;
    fetchSimklWatchlist()
      .then((items) => {
        if (cancelled) return;
        const ids: string[] = [];
        for (const it of items) {
          if (it.ids.imdb) ids.push(it.ids.imdb);
          if (it.ids.tmdb) {
            ids.push(it.type === "movie" ? `tmdb:movie:${it.ids.tmdb}` : `tmdb:tv:${it.ids.tmdb}`);
          }
        }
        setWatchlistSource("simkl", ids);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [simklConnected]);

  return null;
}

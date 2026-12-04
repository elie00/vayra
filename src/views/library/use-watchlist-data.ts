// The watchlist as one list: titles saved on this device, the Stremio library
// and Trakt, merged; shared by the library tab and the phone's My list page.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth";
import { useSettings } from "@/lib/settings";
import { library, removeStremioLibraryItem, type LibraryItem } from "@/lib/stremio";
import { filterLibrary, mergeWatchlist } from "@/lib/watchlist-merge";
import { fetchWatchlist } from "@/lib/trakt/watchlist";
import { useTrakt } from "@/lib/trakt/provider";
import type { TraktItem } from "@/lib/trakt/types";
import {
  readLocalEntries,
  removeFromWatchlist,
  removeFromWatchlistSource,
  setWatchlistSource,
  subscribeWatchlist,
  type LocalEntry,
} from "@/lib/watchlist";
import { readLibrarySnapshot, writeLibrarySnapshot } from "@/views/home/home-snapshot";

export function useWatchlistData() {
  const { authKey, user } = useAuth();
  const { settings } = useSettings();
  const { isConnected: traktConnected } = useTrakt();
  const [stremio, setStremio] = useState<LibraryItem[]>(() => {
    if (!authKey) return [];
    const snap = readLibrarySnapshot(user?._id);
    return snap ? filterLibrary(snap, settings.libraryBookmarkedOnly) : [];
  });
  const [rawCount, setRawCount] = useState(() => {
    if (!authKey) return 0;
    const snap = readLibrarySnapshot(user?._id);
    return snap ? snap.filter((i) => !i.removed).length : 0;
  });
  const [stremioLoading, setStremioLoading] = useState(() => {
    if (!authKey) return false;
    return !readLibrarySnapshot(user?._id);
  });
  const [trakt, setTrakt] = useState<TraktItem[]>([]);
  const [localEntries, setLocalEntries] = useState<LocalEntry[]>(() => readLocalEntries());
  const [traktStatus, setTraktStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");

  useEffect(() => {
    const tick = () => setLocalEntries(readLocalEntries());
    window.addEventListener("storage", tick);
    const unsub = subscribeWatchlist(tick);
    return () => {
      window.removeEventListener("storage", tick);
      unsub();
    };
  }, []);

  useEffect(() => {
    if (!authKey) {
      setStremioLoading(false);
      return;
    }
    let cancelled = false;
    const snap = readLibrarySnapshot(user?._id);
    if (snap) {
      setRawCount(snap.filter((i) => !i.removed).length);
      setStremio(filterLibrary(snap, settings.libraryBookmarkedOnly));
      setStremioLoading(false);
    } else {
      setStremioLoading(true);
    }
    library(authKey)
      .then((items) => {
        if (cancelled) return;
        writeLibrarySnapshot(user?._id, items);
        setRawCount(items.filter((i) => !i.removed).length);
        setStremio(filterLibrary(items, settings.libraryBookmarkedOnly));
        setStremioLoading(false);
      })
      .catch(() => {
        if (!cancelled) setStremioLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authKey, user?._id, settings.libraryBookmarkedOnly]);

  const handleRemove = useCallback(
    async (stremioId: string) => {
      if (!authKey) return;
      const wasLocal = readLocalEntries().some((e) => e.id === stremioId);
      setStremio((prev) => prev.filter((i) => i._id !== stremioId));
      setRawCount((c) => Math.max(0, c - 1));
      try {
        await removeStremioLibraryItem(authKey, stremioId);
        if (wasLocal) removeFromWatchlist(stremioId);
        removeFromWatchlistSource("stremio", stremioId);
      } catch {
        library(authKey)
          .then((items) => {
            setRawCount(items.filter((i) => !i.removed).length);
            setStremio(filterLibrary(items, settings.libraryBookmarkedOnly));
          })
          .catch(() => {});
      }
    },
    [authKey, settings.libraryBookmarkedOnly],
  );

  useEffect(() => {
    if (!traktConnected) {
      setTrakt([]);
      setTraktStatus("idle");
      return;
    }
    let cancelled = false;
    setTraktStatus("loading");
    fetchWatchlist()
      .then((items) => {
        if (!cancelled) {
          setTrakt(items);
          setTraktStatus("ready");
        }
      })
      .catch(() => {
        if (!cancelled) setTraktStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [traktConnected]);

  const merged = useMemo(
    () => mergeWatchlist(localEntries, stremio, trakt),
    [localEntries, stremio, trakt],
  );

  useEffect(() => {
    setWatchlistSource(
      "stremio",
      stremio.map((it) => it._id),
    );
  }, [stremio]);

  useEffect(() => {
    const ids: string[] = [];
    for (const t of trakt) {
      if (t.ids.imdb) ids.push(t.ids.imdb);
      if (t.ids.tmdb) {
        ids.push(t.type === "movie" ? `tmdb:movie:${t.ids.tmdb}` : `tmdb:tv:${t.ids.tmdb}`);
      }
    }
    setWatchlistSource("trakt", ids);
  }, [trakt]);

  return { merged, handleRemove, authKey, trakt, traktConnected, traktStatus, localEntries, rawCount, stremioLoading };
}

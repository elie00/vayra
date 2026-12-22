import { useCallback, useEffect, useRef, useState } from "react";
import { downloadSnapshot, useDownloads } from "@/lib/download/downloads-store";
import { completedDownloadFor, validatedDownloadSource } from "@/lib/download/offline-playback";
import { resolveLocalPlay } from "@/lib/local-library/playback";
import { localPlayerSrc } from "@/lib/local-library/player-src";
import { isLocalUrl } from "@/lib/player/local-url";
import type { PlayInvite } from "@/lib/together/protocol";
import type { PlayerSrc, PlayEpisode } from "@/lib/view";
import type { Meta } from "@/lib/cinemeta";
import type { Settings } from "@/lib/settings";
import type { DebridStore } from "@/lib/debrid/types";
import { fetchAdjacentEpisodes, isAnimeId } from "@/lib/series-episodes";

type OpenPicker = (
  meta: Meta,
  episode?: PlayEpisode,
  opts?: { autoPlay?: boolean; attempt?: number },
) => void;

export function useEpisodeNavigation(params: {
  src: PlayerSrc;
  settings: Settings;
  debrids: DebridStore[];
  authKey: string | null;
  inRoom: boolean;
  isHost: boolean;
  sendInvite: (invite: PlayInvite) => void;
  claimHost: (fresh: boolean) => void;
  replacePlayerSrc: (src: PlayerSrc) => void;
  openPicker: OpenPicker;
}) {
  const { src, settings, inRoom, isHost, replacePlayerSrc, openPicker } = params;
  const metaRef = useRef(src.meta);
  metaRef.current = src.meta;
  const episodeRef = useRef(src.episode);
  episodeRef.current = src.episode;

  const [adjacent, setAdjacent] = useState<{
    prev: PlayEpisode | null;
    next: PlayEpisode | null;
    current: PlayEpisode | null;
  }>({
    prev: null,
    next: null,
    current: null,
  });
  const [onlineTick, setOnlineTick] = useState(0);
  const downloads = useDownloads();
  const downloadsSig = downloads
    .filter(
      (d) =>
        d.metaId === src.meta.id &&
        d.status === "done" &&
        d.receivedBytes > 0 &&
        d.season != null &&
        d.episode != null,
    )
    .map((d) => `${d.season}:${d.episode}`)
    .sort()
    .join("|");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const bump = () => setOnlineTick((n) => n + 1);
    window.addEventListener("online", bump);
    window.addEventListener("offline", bump);
    return () => {
      window.removeEventListener("online", bump);
      window.removeEventListener("offline", bump);
    };
  }, []);

  useEffect(() => {
    const episodic =
      metaRef.current.type === "series" ||
      metaRef.current.type === "anime" ||
      isAnimeId(src.meta.id);
    const ep = episodeRef.current;
    if (!episodic || !ep) {
      setAdjacent({ prev: null, next: null, current: null });
      return;
    }
    let cancelled = false;
    const cur = { season: ep.season, episode: ep.episode };
    fetchAdjacentEpisodes(metaRef.current, cur, {
      tmdbKey: settings.tmdbKey,
      kitsuStreamId: ep.kitsuStreamId,
    })
      .then((r) => {
        if (!cancelled) {
          setAdjacent({ prev: r.prev, next: r.next, current: r.current ?? null });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAdjacent({ prev: null, next: null, current: null });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    src.meta.id,
    src.meta.type,
    src.episode?.season,
    src.episode?.episode,
    src.episode?.kitsuStreamId,
    settings.tmdbKey,
    onlineTick,
    downloadsSig,
  ]);

  const goToEpisode = useCallback(
    (ep: PlayEpisode | null) => {
      if (!ep) return;
      if (inRoom && !isHost) return;
      const dl = completedDownloadFor(downloadSnapshot(), src.meta.id, ep);
      if (dl) {
        void validatedDownloadSource(dl, src.meta, ep)
          .then((nextSrc) => {
            if (nextSrc) replacePlayerSrc(nextSrc);
            else openPicker(src.meta, ep, { autoPlay: true });
          })
          .catch(() => {
            openPicker(src.meta, ep, { autoPlay: true });
          });
        return;
      }
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      if (offline || isLocalUrl(src.url)) {
        const local = resolveLocalPlay(src.meta, ep, src.imdbId ?? null);
        if (local) {
          const localSrc = localPlayerSrc(local);
          replacePlayerSrc({
            ...localSrc,
            meta: {
              ...localSrc.meta,
              id: src.meta.id,
              poster: src.meta.poster ?? localSrc.meta.poster,
              background: src.meta.background,
            },
          });
          return;
        }
      }
      openPicker(src.meta, ep, { autoPlay: true });
    },
    [openPicker, replacePlayerSrc, src.meta, src.url, src.imdbId, inRoom, isHost],
  );

  return { adjacent, swappingEp: false, goToEpisode };
}

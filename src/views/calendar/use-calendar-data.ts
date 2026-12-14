import { useEffect, useMemo, useRef, useState } from "react";
import {
  fetchCalendarRange,
  fetchCustomCalendar,
  monthRangeISO,
  type CalendarItem,
} from "@/lib/calendar";
import {
  calendarCacheKey,
  readCalendarCache,
  writeCalendarCache,
} from "@/lib/calendar-cache";
import {
  fetchAnticipatedCalendar,
  fetchLibraryCalendar,
  fetchSimklCalendar,
  fetchSimklPremieresCalendar,
  fetchTraktCalendar,
} from "@/lib/calendar-sources";
import { t } from "@/lib/i18n";
import type { Settings } from "@/lib/settings";

type Args = {
  source: Settings["calendarSource"];
  authKey: string | null;
  userId?: string;
  traktConnected: boolean;
  simklConnected: boolean;
  settings: Settings;
  year: number;
  month: number;
};

function buildCustomSignature(settings: Settings): string {
  const c = settings.customCalendar;
  return [
    c.trackedPeople.map((p) => p.id).join(","),
    c.genres.join(","),
    c.watchProviders.join(","),
    c.originCountries.join(","),
    `${Number(c.mediaTypes.movie)}${Number(c.mediaTypes.tv)}${Number(c.mediaTypes.anime)}`,
    c.includeTraktAnticipated ? "1" : "0",
    c.includeTraktWatchlist ? "1" : "0",
  ].join("|");
}

export async function fetchCalendarSourceMonth(
  args: Args,
  onPartial?: (items: CalendarItem[]) => void,
): Promise<CalendarItem[] | null> {
  const { source, authKey, userId, traktConnected, simklConnected, settings, year, month } = args;
  if (source === "library") {
    if (!authKey) return null;
    return fetchLibraryCalendar(authKey, year, month, {
      tmdbKey: settings.tmdbKey,
      includeTrakt: traktConnected,
      userId,
      onPartial,
    });
  }
  if (source === "trakt") {
    if (!traktConnected) return null;
    return fetchTraktCalendar(year, month);
  }
  if (source === "simkl") {
    if (!simklConnected) return null;
    return fetchSimklCalendar(year, month, { tmdbKey: settings.tmdbKey });
  }
  if (source === "simkl-anticipated") {
    return fetchSimklPremieresCalendar(year, month);
  }
  if (source === "anticipated") {
    return fetchAnticipatedCalendar(year, month);
  }
  if (source === "custom") {
    if (!settings.tmdbKey) return null;
    const { start, end } = monthRangeISO(year, month);
    const extras: Promise<CalendarItem[]>[] = [];
    if (settings.customCalendar.includeTraktAnticipated) {
      extras.push(fetchAnticipatedCalendar(year, month).catch(() => []));
    }
    if (settings.customCalendar.includeTraktWatchlist && traktConnected) {
      extras.push(fetchTraktCalendar(year, month).catch(() => []));
    }
    const batches = await Promise.all(extras);
    return fetchCustomCalendar({
      apiKey: settings.tmdbKey,
      region: settings.region,
      filters: {
        trackedPeople: settings.customCalendar.trackedPeople,
        genres: settings.customCalendar.genres,
        watchProviders: settings.customCalendar.watchProviders,
        originCountries: settings.customCalendar.originCountries,
        mediaTypes: settings.customCalendar.mediaTypes,
      },
      start,
      end,
      extra: batches.flat(),
    });
  }
  if (!settings.tmdbKey) return null;
  const { start, end } = monthRangeISO(year, month);
  return fetchCalendarRange(settings.tmdbKey, start, end, settings.region);
}

export function cacheKeyForCalendarArgs(args: Args): string {
  return calendarCacheKey({
    source: args.source,
    year: args.year,
    month: args.month,
    region: args.source === "all" || args.source === "custom" ? args.settings.region : "",
    signedIn:
      args.source === "library"
        ? !!args.authKey
        : args.source === "trakt"
          ? args.traktConnected
          : args.source === "simkl"
            ? args.simklConnected
            : false,
    customSig: args.source === "custom" ? buildCustomSignature(args.settings) : "",
  });
}

export function useCalendarData({
  source,
  authKey,
  userId,
  traktConnected,
  simklConnected,
  settings,
  year,
  month,
}: Args) {
  const customSig = useMemo(() => (source === "custom" ? buildCustomSignature(settings) : ""), [source, settings]);

  const cacheKey = useMemo(
    () =>
      calendarCacheKey({
        source,
        year,
        month,
        region: source === "all" || source === "custom" ? settings.region : "",
        signedIn:
          source === "library"
            ? !!authKey
            : source === "trakt"
              ? traktConnected
              : source === "simkl"
                ? simklConnected
                : false,
        customSig,
      }),
    [source, year, month, settings.region, authKey, traktConnected, simklConnected, customSig],
  );

  const initialCache = readCalendarCache(cacheKey);
  const [items, setItems] = useState<CalendarItem[]>(() => initialCache?.items ?? []);
  const [loading, setLoading] = useState<boolean>(() => !initialCache);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const prevKeyRef = useRef(cacheKey);

  if (prevKeyRef.current !== cacheKey) {
    prevKeyRef.current = cacheKey;
    const hit = readCalendarCache(cacheKey);
    setItems(hit?.items ?? []);
    setLoading(!hit);
    setRefreshing(Boolean(hit && !hit.fresh));
    setError(null);
  }

  useEffect(() => {
    let cancelled = false;
    setError(null);

    const cached = readCalendarCache(cacheKey);
    if (cached?.fresh) {
      setItems(cached.items);
      setLoading(false);
      setRefreshing(false);
    } else {
      if (cached) {
        setItems(cached.items);
        setLoading(false);
        setRefreshing(true);
      } else {
        setLoading(true);
        setRefreshing(false);
      }

      fetchCalendarSourceMonth(
        { source, authKey, userId, traktConnected, simklConnected, settings, year, month },
        (partial) => {
          if (cancelled || partial.length === 0) return;
          setItems(partial);
          setLoading(false);
          setRefreshing(true);
        },
      )
        .then((rows) => {
          if (cancelled) return;
          if (rows === null) {
            setItems([]);
            return;
          }
          writeCalendarCache(cacheKey, rows);
          setItems(rows);
        })
        .catch((e) => {
          if (!cancelled && !cached) {
            setError(e instanceof Error ? e.message : t("Failed to load"));
          }
        })
        .finally(() => {
          if (!cancelled) {
            setLoading(false);
            setRefreshing(false);
          }
        });
    }

    // Silently prefetch next month into persistent cache so stepping forward is instant.
    const nextMonth = month === 11 ? 0 : month + 1;
    const nextYear = month === 11 ? year + 1 : year;
    const nextKey = calendarCacheKey({
      source,
      year: nextYear,
      month: nextMonth,
      region: source === "all" || source === "custom" ? settings.region : "",
      signedIn:
        source === "library"
          ? !!authKey
          : source === "trakt"
            ? traktConnected
            : source === "simkl"
              ? simklConnected
              : false,
      customSig,
    });
    const nextHit = readCalendarCache(nextKey);
    if (!nextHit?.fresh) {
      void fetchCalendarSourceMonth({
        source,
        authKey,
        userId,
        traktConnected,
        simklConnected,
        settings,
        year: nextYear,
        month: nextMonth,
      })
        .then((rows) => {
          if (!cancelled && rows) writeCalendarCache(nextKey, rows);
        })
        .catch(() => undefined);
    }

    if (simklConnected) {
      void fetchSimklPremieresCalendar(year, month).catch(() => undefined);
    }

    return () => {
      cancelled = true;
    };
  }, [
    cacheKey,
    customSig,
    source,
    authKey,
    userId,
    traktConnected,
    simklConnected,
    settings,
    year,
    month,
  ]);

  return { items, loading, refreshing, error };
}

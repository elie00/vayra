import type { StreamingService } from "../settings";
import { get } from "./tmdb/tmdb-client";

type Service = {
  id: number;
  providerIds?: number[];
  name: string;
  logo: string;
  tint: string;
  logoHeight?: number;
  logoFilter?: string;
};

const FORCE_WHITE = "brightness(0) invert(1)";

export const SERVICES: Record<StreamingService, Service> = {
  netflix: { id: 8, name: "Netflix", logo: "/services/netflix.svg", tint: "#E50914" },
  disney: {
    id: 337,
    name: "Disney+",
    logo: "/services/disney.svg",
    tint: "#0E47A1",
    logoHeight: 46,
    logoFilter: FORCE_WHITE,
  },
  hulu: { id: 15, name: "Hulu", logo: "/services/hulu.svg", tint: "#1CE783" },
  prime: { id: 9, providerIds: [9, 119], name: "Prime Video", logo: "/services/prime.svg", tint: "#00A8E1" },
  apple: { id: 350, name: "Apple TV+", logo: "/services/apple.svg", tint: "#FFFFFF" },
  max: { id: 1899, providerIds: [1899, 384], name: "Max", logo: "/services/max.svg", tint: "#9B6CFF" },
  paramount: {
    id: 531,
    providerIds: [531, 582, 1715, 1854],
    name: "Paramount+",
    logo: "/services/paramount.svg",
    tint: "#0064FF",
  },
  peacock: { id: 386, providerIds: [386, 387], name: "Peacock", logo: "/services/peacock.svg", tint: "#8267FF" },
  crunchyroll: { id: 283, name: "Crunchyroll", logo: "/services/crunchyroll.svg", tint: "#F47521" },
};

export function providerIdsFor(svc: Service): string {
  const ids = svc.providerIds ?? [svc.id];
  return ids.join("|");
}

/** Where a service's catalog comes from when the user's region does not offer it. */
const HOME_REGION = "US";
const regionProviders = new Map<string, Promise<Set<number> | null>>();

/** Provider ids TMDB lists for a region, or null when the list could not be fetched. */
function providersIn(key: string, region: string): Promise<Set<number> | null> {
  const cached = regionProviders.get(region);
  if (cached) return cached;
  const pending = Promise.all(
    (["movie", "tv"] as const).map((kind) =>
      get<{ results?: { provider_id: number }[] }>(key, `watch/providers/${kind}`, { watch_region: region }),
    ),
  ).then((lists) => {
    if (lists.every((l) => !l?.results)) {
      regionProviders.delete(region);
      return null;
    }
    return new Set(lists.flatMap((l) => l?.results ?? []).map((p) => p.provider_id));
  });
  regionProviders.set(region, pending);
  return pending;
}

/** The region to browse a service's catalog in: the user's own, or the service's home
 * region when it is not offered there (Hulu or Peacock outside the US showed nothing). */
export async function catalogRegion(key: string, svc: StreamingService, region: string): Promise<string> {
  const user = region || HOME_REGION;
  const offered = await providersIn(key, user);
  const ids = SERVICES[svc].providerIds ?? [SERVICES[svc].id];
  return !offered || ids.some((id) => offered.has(id)) ? user : HOME_REGION;
}

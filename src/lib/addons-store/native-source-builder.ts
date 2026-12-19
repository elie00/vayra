import { COMET_ID, cometUrlFor } from "@/lib/addon-store";
import {
  torboxAddonFor,
  torrentioAddonFor,
  torrentioConfigFor,
  type DebridKeySet,
} from "@/lib/addons";
import { liteHttpStreamTransportUrl } from "@/lib/lite/addon-pack";
import { CURATED_ADDONS } from "./curated";

export type NativeDebridProviderId = "rd" | "tb" | "ad" | "pm" | "dl";

export type NativeDebridProviderMeta = {
  id: NativeDebridProviderId;
  label: string;
  shortLabel: string;
  settingsKey: keyof Required<DebridKeySet>;
  cometService: string;
  keyHelpUrl: string;
};

export const NATIVE_DEBRID_PROVIDERS: readonly NativeDebridProviderMeta[] = [
  {
    id: "rd",
    label: "Real-Debrid",
    shortLabel: "RD",
    settingsKey: "rdKey",
    cometService: "realdebrid",
    keyHelpUrl: "https://real-debrid.com/apitoken",
  },
  {
    id: "tb",
    label: "TorBox",
    shortLabel: "TB",
    settingsKey: "tbKey",
    cometService: "torbox",
    keyHelpUrl: "https://torbox.app/settings",
  },
  {
    id: "ad",
    label: "AllDebrid",
    shortLabel: "AD",
    settingsKey: "adKey",
    cometService: "alldebrid",
    keyHelpUrl: "https://alldebrid.com/apikeys/",
  },
  {
    id: "pm",
    label: "Premiumize",
    shortLabel: "PM",
    settingsKey: "pmKey",
    cometService: "premiumize",
    keyHelpUrl: "https://www.premiumize.me/account",
  },
  {
    id: "dl",
    label: "Debrid-Link",
    shortLabel: "DL",
    settingsKey: "dlKey",
    cometService: "debridlink",
    keyHelpUrl: "https://debrid-link.com/webapp/apikey",
  },
] as const;

export type NativeSourceDescriptor = {
  id: string;
  name: string;
  description: string;
  url: string;
  kind: "debrid" | "free";
};

function curatedUrlFor(id: string): string | null {
  return CURATED_ADDONS.find((entry) => entry.id === id)?.transportUrl ?? null;
}

export const NATIVE_STARTER_FREE_SOURCES: readonly NativeSourceDescriptor[] = [
  {
    id: "webstreamr-mbg",
    name: "WebStreamrMBG",
    description: "Direct HTTP streams without debrid or torrents.",
    url: liteHttpStreamTransportUrl(),
    kind: "free",
  },
  ...(curatedUrlFor("com.notorrent.addon")
    ? [
        {
          id: "com.notorrent.addon",
          name: "NoTorrent",
          description: "Zero-config HTTP scraper streams for movies and series.",
          url: curatedUrlFor("com.notorrent.addon")!,
          kind: "free" as const,
        },
      ]
    : []),
  ...(curatedUrlFor("com.keopps.peerflix")
    ? [
        {
          id: "com.keopps.peerflix",
          name: "Peerflix",
          description: "Direct peer-to-peer torrent streams with no debrid key.",
          url: curatedUrlFor("com.keopps.peerflix")!,
          kind: "free" as const,
        },
      ]
    : []),
];

export function describeNativeDebridSources(
  provider: NativeDebridProviderId,
  apiKey: string,
  preferredLanguages: string[] = [],
): NativeSourceDescriptor[] {
  const key = apiKey.trim();
  if (!key) return [];
  const meta = NATIVE_DEBRID_PROVIDERS.find((p) => p.id === provider);
  if (!meta) return [];

  const keys: DebridKeySet = { [meta.settingsKey]: key };
  const torrentioBase = torrentioAddonFor(keys);
  const torrentioUrl =
    preferredLanguages.length > 0
      ? `https://torrentio.strem.fun/${torrentioConfigFor(keys, preferredLanguages)}/manifest.json`
      : torrentioBase.transportUrl;

  const sources: NativeSourceDescriptor[] = [
    {
      id: torrentioBase.manifest.id,
      name: torrentioBase.manifest.name,
      description: `Primary indexer pack configured with ${meta.label}.`,
      url: torrentioUrl,
      kind: "debrid",
    },
    {
      id: COMET_ID,
      name: "Comet",
      description: `Fast backup stream resolver configured with ${meta.label}.`,
      url: cometUrlFor(meta.cometService, key),
      kind: "debrid",
    },
  ];

  if (provider === "tb") {
    const torbox = torboxAddonFor(key);
    if (torbox) {
      sources.push({
        id: torbox.manifest.id,
        name: torbox.manifest.name,
        description: "Official TorBox addon for cached streams and anime.",
        url: torbox.transportUrl,
        kind: "debrid",
      });
    }
  }

  return sources;
}

export function nativeDebridProviderMeta(
  id: NativeDebridProviderId,
): NativeDebridProviderMeta {
  return NATIVE_DEBRID_PROVIDERS.find((p) => p.id === id) ?? NATIVE_DEBRID_PROVIDERS[0];
}

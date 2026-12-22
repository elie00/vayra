import type { Settings } from "./types";

/**
 * Settings scoped strictly to the local device (GPU/HDR capabilities, hardware
 * decoder, OS windowing/tray, audio output device, local filesystem paths, and
 * device cache/bandwidth quotas). These must NEVER be exported into portable
 * profile backups or overwritten when importing settings from another machine.
 */
export const DEVICE_SETTING_KEYS = [
  "playerEngine",
  "mpvHwdec",
  "mpvQuality",
  "mpvExtraOptions",
  "mpvBufferBoost",
  "mpvDownmixStereo",
  "mpvTweaks",
  "playerMacEdr",
  "playerRtxHdr",
  "playerD3d11Flip",
  "playerHdrToSdr",
  "playerHdrOpaqueWindow",
  "playerHdrStage",
  "playerDisplayPanel",
  "playerMotionInterp",
  "playerMpvEmbed",
  "playerSvp",
  "svpVpyPath",
  "svpScope",
  "playerAnime4k",
  "playerAnime4kShaders",
  "playerAnime4kMode",
  "playerAnime4kTier",
  "playerAnime4kFolder",
  "playerAnime4kOverride",
  "audioDevice",
  "useNativeTitleBar",
  "closeToTray",
  "trayAlwaysOnTop",
  "pauseMinimized",
  "pauseUnfocused",
  "serveWebUi",
  "downloadDir",
  "smartDownloadNextEpisode",
  "streamCacheDir",
  "streamCacheMaxGb",
  "streamCacheRetentionHours",
  "streamUploadLimitKbps",
  "bandwidthMbps",
  "remoteStreamServerUrl",
  "remoteStreamServerStrict",
] as const satisfies ReadonlyArray<keyof Settings>;

export type DeviceSettingKey = (typeof DEVICE_SETTING_KEYS)[number];

const DEVICE_SETTING_KEY_SET: ReadonlySet<string> = new Set<string>(DEVICE_SETTING_KEYS);

export function isDeviceSettingKey(key: string): key is DeviceSettingKey {
  return DEVICE_SETTING_KEY_SET.has(key);
}

/** Return a shallow copy with every device-local hardware/path/quota key removed. */
export function stripDeviceSettings<T extends Record<string, unknown>>(raw: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!DEVICE_SETTING_KEY_SET.has(key)) out[key] = value;
  }
  return out as Partial<T>;
}

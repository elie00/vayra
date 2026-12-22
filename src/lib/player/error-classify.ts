import type { PlayerSnapshot } from "./bridge";

export type PlayerErrorCode = NonNullable<PlayerSnapshot["errorCode"]>;

const NETWORK_ERROR_RE =
  /\b(401|403|404|408|410|429|500|502|503|504)\b|http|tls|ssl|dns|network|timeout|timed out|connection|refused|reset|unreachable|socket|broken pipe|io error|datasource|httpdatasource|unknownhost|connectexception|sockettimeout|failed to connect|name or service not known|server returned|eof while reading/i;

const CODEC_ERROR_RE =
  /codec|decoder|mediacodec|unsupported.*(format|codec|audio|video|profile)|no decoder|failed to initialize.*decoder|unrecognized.*format|demux|avcodec|hwdec|format not supported/i;

const DECODE_ERROR_RE =
  /decode|corrupt|invalid data|malformed|bitstream|damaged/i;

const SOURCE_ERROR_RE =
  /source|file not found|no such file|cannot open|failed to open|opening failed|unrecognizedinputformat|empty file/i;

/**
 * Normalize raw engine error strings (mpv logs, ExoPlayer PlaybackException,
 * HLS.js fatal details) into the shared PlayerSnapshot error taxonomy so retry,
 * transcode rescue, and user feedback treat network vs codec vs source failures
 * consistently across desktop and Android.
 */
export function classifyPlayerError(
  detail: string | null | undefined,
  fallback: PlayerErrorCode = "source",
): PlayerErrorCode {
  const text = (detail ?? "").trim();
  if (!text) return fallback;
  if (NETWORK_ERROR_RE.test(text)) return "network";
  if (CODEC_ERROR_RE.test(text)) return "codec";
  if (DECODE_ERROR_RE.test(text)) return "decode";
  if (SOURCE_ERROR_RE.test(text)) return "source";
  return fallback;
}

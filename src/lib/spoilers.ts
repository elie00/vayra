export type SpoilerSettings = {
  hideSpoilers: boolean;
  spoilerHideThumbnails: boolean;
  spoilerHideTitles: boolean;
  spoilerHideDescriptions: boolean;
  spoilerSkipNext: boolean;
  blurEpisodes: boolean;
};

export type SpoilerMask = { thumb: boolean; title: boolean; desc: boolean };

const CLEAR: SpoilerMask = { thumb: false, title: false, desc: false };

export const SPOILER_THUMB_CLASS =
  "blur-[14px] scale-[1.04] transition-[filter,transform] duration-200";
export const SPOILER_TEXT_CLASS =
  "blur-[5px] select-none transition-[filter] duration-200";

export function spoilerMaskFor(
  s: SpoilerSettings,
  opts: { watched: boolean; isNextUp: boolean },
): SpoilerMask {
  if (!s.hideSpoilers) return CLEAR;
  if (opts.watched) return CLEAR;
  if (s.spoilerSkipNext && opts.isNextUp) return CLEAR;
  return {
    thumb: s.spoilerHideThumbnails,
    title: s.spoilerHideTitles,
    desc: s.spoilerHideDescriptions,
  };
}

/** A pause near the beginning cannot make the rest of an episode safe. */
export function episodePageBlurred(
  s: SpoilerSettings,
  opts: { watched: boolean },
): boolean {
  if (!s.hideSpoilers || !s.blurEpisodes) return false;
  return !opts.watched;
}

export function spoilerActive(mask: SpoilerMask): boolean {
  return mask.thumb || mask.title || mask.desc;
}

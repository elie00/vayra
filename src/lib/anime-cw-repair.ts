import { library, libraryPut, type LibraryItem } from "@/lib/stremio";

const TT_ID = /^tt\d+$/;
const ANIME_VID = /^(kitsu|mal|anilist|anidb):/;

export function isCorruptAnimeEntry(i: LibraryItem): boolean {
  if (!TT_ID.test(i._id)) return false;
  if (i.removed && !i.temp) return false;
  const vid = i.state?.video_id ?? "";
  return ANIME_VID.test(vid);
}

export async function findCorruptAnimeEntries(authKey: string): Promise<LibraryItem[]> {
  const items = await library(authKey);
  return items.filter(isCorruptAnimeEntry);
}

export async function healCorruptAnimeEntries(
  authKey: string,
  items: LibraryItem[],
): Promise<number> {
  const now = new Date().toISOString();
  let removed = 0;
  for (const i of items) {
    await libraryPut(authKey, { ...i, removed: true, temp: false, _mtime: now }).catch(() => {});
    removed += 1;
  }
  return removed;
}

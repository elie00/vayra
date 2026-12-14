/**
 * Promethee-inspired bold filled media frame glyph for Playlists VOD.
 */
export function PlaylistVodIcon({ active = false }: { active?: boolean }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        fill="currentColor"
        opacity={active ? 1 : 0.92}
        d="M5.4 4.2h13.2a3 3 0 0 1 3 3v9.6a3 3 0 0 1-3 3H5.4a3 3 0 0 1-3-3V7.2a3 3 0 0 1 3-3Zm4.45 4.95a.6.6 0 0 1 .9-.52l4.9 2.85a.6.6 0 0 1 0 1.04l-4.9 2.85a.6.6 0 0 1-.9-.52v-5.7Z"
      />
    </svg>
  );
}

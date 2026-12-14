/**
 * Promethee-inspired bold TV screen glyph for Series.
 */
export function TvIcon({ active = false }: { active?: boolean }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M8.4 3.4 11.7 7.1M15.6 3.4 12.3 7.1"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        fill="currentColor"
        d="M5.2 7.2h13.6a2.6 2.6 0 0 1 2.6 2.6v8.4a2.6 2.6 0 0 1-2.6 2.6H5.2a2.6 2.6 0 0 1-2.6-2.6V9.8a2.6 2.6 0 0 1 2.6-2.6Zm.75 2.55a.85.85 0 0 0-.85.85v6.8a.85.85 0 0 0 .85.85h12.1a.85.85 0 0 0 .85-.85v-6.8a.85.85 0 0 0-.85-.85H5.95Z"
      />
      <rect
        x="7"
        y="12.2"
        width="10"
        height="1.8"
        rx="0.9"
        fill="currentColor"
        opacity={active ? 0.95 : 0.45}
      />
    </svg>
  );
}

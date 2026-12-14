/**
 * Promethee-inspired bold geometric anime kitsune glyph rendered directly as a 24x24 SVG.
 */
export function AnimeIcon({ active = false }: { active?: boolean }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={active ? "scale-105 transition-transform duration-200" : "transition-transform duration-200"}
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        fill="currentColor"
        d="M4.2 4.35c-.55.4-.75 1.15-.6 2.2L3.3 12.2C3.3 17.35 6.9 20.6 12 20.6s8.7-3.25 8.7-8.4l-.3-5.65c.15-1.05-.05-1.8-.6-2.2-.85-.6-2.65.1-4.65 1.8a10.4 10.4 0 0 0-6.3 0C6.85 4.45 5.05 3.75 4.2 4.35Zm3.55 7.4a1.45 1.45 0 0 1 2.9 0v1.3a1.45 1.45 0 0 1-2.9 0v-1.3Zm5.6 0a1.45 1.45 0 0 1 2.9 0v1.3a1.45 1.45 0 0 1-2.9 0v-1.3Z"
      />
    </svg>
  );
}

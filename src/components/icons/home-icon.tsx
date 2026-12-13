/**
 * Promethee-inspired bold filled home glyph with a crisp arched doorway cutout.
 */
export function HomeIcon({ active = false }: { active?: boolean }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={active ? "text-ink" : undefined}
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        fill="currentColor"
        d="M10.75 3.65a2.1 2.1 0 0 1 2.5 0l6.6 4.95A2.4 2.4 0 0 1 20.8 10.52V18.4A2.6 2.6 0 0 1 18.2 21h-3.45a.5.5 0 0 1-.5-.5v-4.95a2.25 2.25 0 1 0-4.5 0v4.95a.5.5 0 0 1-.5.5H5.8A2.6 2.6 0 0 1 3.2 18.4v-7.88a2.4 2.4 0 0 1 .95-1.92l6.6-4.95Z"
      />
    </svg>
  );
}

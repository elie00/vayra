/**
 * Promethee-inspired bold filled gear glyph rendered directly as a 24x24 SVG.
 */
export function SettingsIcon({ active = false }: { active?: boolean }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={active ? "animate-gear-spin" : undefined}
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        fill="currentColor"
        d="M10.45 2.8a1.4 1.4 0 0 1 3.1 0l.35 1.65c.52.14 1.02.35 1.49.62l1.42-.92a1.4 1.4 0 0 1 2.2 2.2l-.92 1.42c.27.47.48.97.62 1.49l1.65.35a1.4 1.4 0 0 1 0 3.1l-1.65.35c-.14.52-.35 1.02-.62 1.49l.92 1.42a1.4 1.4 0 0 1-2.2 2.2l-1.42-.92c-.47.27-.97.48-1.49.62l-.35 1.65a1.4 1.4 0 0 1-3.1 0l-.35-1.65a6.9 6.9 0 0 1-1.49-.62l-1.42.92a1.4 1.4 0 0 1-2.2-2.2l.92-1.42a6.9 6.9 0 0 1-.62-1.49l-1.65-.35a1.4 1.4 0 0 1 0-3.1l1.65-.35c.14-.52.35-1.02.62-1.49l-.92-1.42a1.4 1.4 0 0 1 2.2-2.2l1.42.92c.47-.27.97-.48 1.49-.62l.35-1.65ZM12 8.75a3.25 3.25 0 1 0 0 6.5 3.25 3.25 0 0 0 0-6.5Z"
      />
    </svg>
  );
}

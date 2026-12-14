/**
 * Promethee-inspired bold filled rounded star glyph for Kids.
 */
export function KidsIcon({ active = false }: { active?: boolean }) {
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
        d="M12 2.9c.7 0 1.35.4 1.65 1.05l1.95 4.05 4.45.65c.72.1 1.3.6 1.52 1.3.22.68.02 1.43-.5 1.93l-3.22 3.12.76 4.42c.12.7-.17 1.42-.76 1.84a1.82 1.82 0 0 1-1.98.14L12 19.3l-3.97 2.1a1.82 1.82 0 0 1-1.98-.14 1.82 1.82 0 0 1-.76-1.84l.76-4.42-3.22-3.12a1.82 1.82 0 0 1-.5-1.93c.22-.7.8-1.2 1.52-1.3l4.45-.65L10.35 3.95A1.82 1.82 0 0 1 12 2.9Zm-2.1 9.65a.85.85 0 0 0-1.34 1.04 4.3 4.3 0 0 0 6.88 0 .85.85 0 0 0-1.34-1.04 2.6 2.6 0 0 1-4.2 0Z"
      />
    </svg>
  );
}

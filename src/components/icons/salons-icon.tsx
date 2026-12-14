/**
 * Promethee-inspired bold filled dual-person glyph for Watch Parties / Salons.
 */
export function SalonsIcon({ active = false }: { active?: boolean }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="9.2" cy="8" r="3.1" fill="currentColor" />
      <path
        fill="currentColor"
        d="M3.2 18.95c0-2.9 2.65-5.15 6-5.15s6 2.25 6 5.15a1.25 1.25 0 0 1-1.25 1.25H4.45A1.25 1.25 0 0 1 3.2 18.95Z"
      />
      <circle cx="16.1" cy="8.9" r="2.4" fill="currentColor" opacity={active ? 1 : 0.85} />
      <path
        fill="currentColor"
        opacity={active ? 1 : 0.85}
        d="M15.4 13.7c2.95.2 5.4 2.1 5.4 4.85 0 .7-.55 1.25-1.25 1.25h-2.9c.15-.35.25-.75.25-1.15 0-1.9-.6-3.6-1.5-4.95Z"
      />
    </svg>
  );
}

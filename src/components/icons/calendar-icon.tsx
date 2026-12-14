/**
 * Promethee-inspired bold filled calendar glyph for Release Calendar.
 */
export function CalendarIcon({ active = false }: { active?: boolean }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="7" y="2.8" width="2.4" height="3.6" rx="1.2" fill="currentColor" />
      <rect x="14.6" y="2.8" width="2.4" height="3.6" rx="1.2" fill="currentColor" />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        fill="currentColor"
        d="M5.6 5.4h12.8A2.6 2.6 0 0 1 21 8v10.2a2.6 2.6 0 0 1-2.6 2.6H5.6A2.6 2.6 0 0 1 3 18.2V8a2.6 2.6 0 0 1 2.6-2.6Zm0 4.7a.75.75 0 0 0-.75.75v6.85a.75.75 0 0 0 .75.75h12.8a.75.75 0 0 0 .75-.75v-6.85a.75.75 0 0 0-.75-.75H5.6Z"
      />
      <rect x="7.1" y="12.1" width="2.5" height="2.2" rx="0.8" fill="currentColor" />
      <rect x="10.75" y="12.1" width="2.5" height="2.2" rx="0.8" fill="currentColor" />
      <rect x="14.4" y="12.1" width="2.5" height="2.2" rx="0.8" fill="currentColor" />
      <rect x="7.1" y="15.3" width="2.5" height="2.2" rx="0.8" fill="currentColor" />
      <rect
        x="10.75"
        y="15.3"
        width="2.5"
        height="2.2"
        rx="0.8"
        fill="currentColor"
        opacity={active ? 1 : 0.75}
      />
    </svg>
  );
}

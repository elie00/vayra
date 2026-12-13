/**
 * Promethee-inspired bold search magnifier with a solid focal dot inside the lens.
 */
export function SidebarSearchIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle
        cx="10.75"
        cy="10.75"
        r="6.25"
        stroke="currentColor"
        strokeWidth="2.35"
      />
      <circle cx="10.75" cy="10.75" r="2.2" fill="currentColor" />
      <path
        d="M15.4 15.4 19.75 19.75"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

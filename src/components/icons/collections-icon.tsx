/**
 * Promethee-inspired bold stacked-cards glyph for Collections.
 */
export function CollectionsIcon({ active = false }: { active?: boolean }) {
  const deckStyle = (dy: number) => ({
    transform: active ? `translateY(${dy}px)` : "translateY(0)",
    transition: "transform 280ms cubic-bezier(0.16, 1, 0.3, 1)",
  });

  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      style={{ overflow: "visible" }}
    >
      <rect
        x="6.5"
        y="3.5"
        width="11"
        height="2.4"
        rx="1.2"
        fill="currentColor"
        opacity={active ? 0.85 : 0.45}
        style={deckStyle(-1.2)}
      />
      <rect
        x="4.5"
        y="6.9"
        width="15"
        height="2.6"
        rx="1.3"
        fill="currentColor"
        opacity={active ? 0.95 : 0.7}
        style={deckStyle(-0.6)}
      />
      <rect x="3" y="10.5" width="18" height="10" rx="2.6" fill="currentColor" />
    </svg>
  );
}

/**
 * Promethee-inspired bold rounded bento grid glyph for Catalogs.
 */
export function CatalogsIcon({ active = false }: { active?: boolean }) {
  const tileStyle = (dx: number, dy: number) => ({
    transformBox: "fill-box" as const,
    transformOrigin: "center",
    transform: active ? `translate(${dx}px, ${dy}px)` : "translate(0, 0)",
    transition: "transform 280ms cubic-bezier(0.16, 1, 0.3, 1)",
  });

  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ overflow: "visible" }}>
      <rect x="3.5" y="3.5" width="7.6" height="7.6" rx="2.1" fill="currentColor" style={tileStyle(-0.6, -0.6)} />
      <rect x="12.9" y="3.5" width="7.6" height="7.6" rx="2.1" fill="currentColor" style={tileStyle(0.6, -0.6)} />
      <rect x="3.5" y="12.9" width="7.6" height="7.6" rx="2.1" fill="currentColor" style={tileStyle(-0.6, 0.6)} />
      <rect
        x="12.9"
        y="12.9"
        width="7.6"
        height="7.6"
        rx="2.1"
        fill="currentColor"
        opacity={active ? 1 : 0.72}
        style={tileStyle(0.6, 0.6)}
      />
    </svg>
  );
}

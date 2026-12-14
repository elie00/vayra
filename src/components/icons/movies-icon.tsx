/**
 * Promethee-inspired bold filled clapperboard glyph for Movies.
 */
export function MoviesIcon({ active = false }: { active?: boolean }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      style={{ overflow: "visible" }}
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        fill="currentColor"
        d="M3.2 10.4h17.6v7.8A2.6 2.6 0 0 1 18.2 20.8H5.8a2.6 2.6 0 0 1-2.6-2.6v-7.8Zm7.25 2.45a.55.55 0 0 1 .84-.47l3.95 2.35a.55.55 0 0 1 0 .94l-3.95 2.35a.55.55 0 0 1-.84-.47v-4.7Z"
      />
      <g
        style={{
          transformOrigin: "3.2px 9.6px",
          transformBox: "fill-box",
          transform: active ? "rotate(-22deg)" : "rotate(0deg)",
          transition: "transform 280ms cubic-bezier(0.16, 1, 0.3, 1)",
        }}
      >
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          fill="currentColor"
          d="M5.6 3.6h12.8a2.4 2.4 0 0 1 2.4 2.4v2.6H3.2V6a2.4 2.4 0 0 1 2.4-2.4Zm1.9 1.3-1.45 2.4h1.7l1.45-2.4H7.5Zm4.1 0-1.45 2.4h1.7l1.45-2.4h-1.7Zm4.1 0-1.45 2.4h1.7l1.45-2.4h-1.7Z"
        />
      </g>
    </svg>
  );
}

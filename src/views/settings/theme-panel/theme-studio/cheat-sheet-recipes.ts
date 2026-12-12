export type Recipe = { title: string; lang: "css" | "html" | "js"; code: string; why: string };

export const RECIPES: Recipe[] = [
  {
    title: "Tint the cinema badge",
    lang: "css",
    code: `.harbor-cinema-badge {
  color: #ffffff;
  border-color: rgba(255, 255, 255, 0.35);
}`,
    why: "Recolor an accent-flavored badge without touching the global accent.",
  },
  {
    title: "Solid black search backdrop",
    lang: "css",
    code: `.harbor-search-backdrop {
  background: #000 !important;
  backdrop-filter: blur(28px);
}`,
    why: "Replace the default frosted backdrop for maximum focus.",
  },
  {
    title: "Accent glow on poster cards",
    lang: "css",
    code: `html[data-theme-card="custom"] .pick-card:hover {
  box-shadow:
    0 0 0 2px var(--color-accent),
    0 18px 40px -10px var(--color-accent-soft);
}`,
    why: "Fires only when the theme picks the Custom card style.",
  },
  {
    title: "Custom sidebar (replaces built-in chrome)",
    lang: "html",
    code: `<aside style="pointer-events:auto; position:fixed; inset:0 auto 0 0;
              width:220px; display:flex; flex-direction:column; gap:18px;
              padding:26px 16px; background:var(--color-surface);
              border-right:1px solid var(--color-edge); z-index:60;">
  <div style="font:600 26px var(--font-display); color:var(--color-ink);">VAYRA</div>
  <button onclick="window.vayra.navigate('home')">Home</button>
  <button onclick="window.vayra.navigate('movies')">Movies</button>
  <button onclick="window.vayra.navigate('shows')">Shows</button>
  <button onclick="window.vayra.navigate('settings')">Settings</button>
</aside>`,
    why: "Set layout to Custom. Your HTML becomes the chrome, wired with window.vayra.navigate().",
  },
  {
    title: "Shift content over for your sidebar",
    lang: "css",
    code: `html[data-theme-layout="custom"]:not([data-chrome-hidden]) main {
  padding-left: 244px !important;
}`,
    why: "Keep content from sliding under a fixed custom sidebar, and skip the shift during playback.",
  },
  {
    title: "Highlight the active nav item",
    lang: "css",
    code: `[data-vayra-nav][data-active] {
  background: var(--color-raised);
  color: var(--color-ink);
}`,
    why: "Builder-generated nav buttons get data-active on the current view automatically.",
  },
  {
    title: "Corner watermark",
    lang: "html",
    code: `<div style="position:fixed; bottom:10px; right:12px; z-index:90;
            font:500 11px var(--font-sans); color:var(--color-ink-subtle);
            opacity:0.6; letter-spacing:0.08em; text-transform:uppercase;">
  Built with my theme
</div>`,
    why: "Token references mean the watermark adapts to your palette.",
  },
  {
    title: "React to view changes in JS",
    lang: "js",
    code: `window.addEventListener('vayra:scroll-top', (e) => {
  console.info('now viewing', e.detail.view);
});`,
    why: "VAYRA dispatches lifecycle events on window. Listen from your theme JS.",
  },
];

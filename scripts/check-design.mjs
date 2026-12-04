import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = path.join(projectRoot, "src");

const read = (relativePath) => fs.readFileSync(path.join(projectRoot, relativePath), "utf8");

function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(absolute);
    return /\.(?:css|ts|tsx)$/.test(entry.name) ? [absolute] : [];
  });
}

function lineOf(text, pattern) {
  const match = text.match(pattern);
  if (!match || match.index === undefined) return 1;
  return text.slice(0, match.index).split("\n").length;
}

const failures = [];
const checks = [];

function check(name, condition, relativePath, pattern, message) {
  checks.push(name);
  if (condition) return;
  const text = read(relativePath);
  failures.push(`${relativePath}:${lineOf(text, pattern)} - ${message}`);
}

const indexHtml = read("index.html");
const indexCss = read("src/index.css");
const accessibilityNavigation = read("src/components/accessibility-navigation.tsx");
const authModal = read("src/components/auth-modal.tsx");
const searchHotkey = read("src/components/search/search-hotkey.tsx");
const windowControls = read("src/chrome/window-controls.tsx");
const windowResizeEdges = read("src/chrome/window-resize-edges.tsx");
const windowContract = read("src/lib/window.ts");
const mobileRoot = path.join(projectRoot, "src/mobile");

check(
  "browser zoom remains available",
  !/(?:user-scalable\s*=\s*no|maximum-scale\s*=\s*1)/i.test(indexHtml),
  "index.html",
  /<meta\s+name="viewport"/,
  "viewport must not disable browser zoom",
);
check(
  "native dark surface metadata",
  /<meta\s+name="theme-color"\s+content="#0a0b0d"/.test(indexHtml),
  "index.html",
  /<head>/,
  "missing theme-color matching the VAYRA canvas",
);
check(
  "boot motion follows user preference",
  /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?#harbor-boot svg\s*\{\s*animation:\s*none/.test(indexHtml),
  "index.html",
  /#harbor-boot svg/,
  "boot animation needs a reduced-motion variant",
);
check(
  "global focus covers form controls",
  /input:focus-visible/.test(indexCss) && /textarea:focus-visible/.test(indexCss),
  "src/index.css",
  /button:focus-visible/,
  "input and textarea need a visible focus treatment",
);
check(
  "global reduced-motion fallback",
  /prefers-reduced-motion:\s*reduce[\s\S]*?animation-duration:\s*0\.01ms\s*!important[\s\S]*?transition-duration:\s*0\.01ms\s*!important/.test(indexCss),
  "src/index.css",
  /prefers-reduced-motion:\s*reduce/,
  "animations and transitions need a global reduced-motion fallback",
);
check(
  "keyboard navigation announcement",
  /href="#vayra-current-content"/.test(accessibilityNavigation) && /aria-live="polite"/.test(accessibilityNavigation),
  "src/components/accessibility-navigation.tsx",
  /export function/,
  "skip navigation and polite route announcements are required",
);
check(
  "authentication form semantics",
  /name="vayra-email"/.test(authModal) &&
    /name="vayra-otp"/.test(authModal) &&
    /autoComplete="one-time-code"/.test(authModal) &&
    /aria-live="polite"/.test(authModal) &&
    /overscroll-contain/.test(authModal),
  "src/components/auth-modal.tsx",
  /function VayraEmailModal/,
  "auth fields need names, autocomplete, inline async feedback, and contained modal scroll",
);
check(
  "macOS app search convention",
  /os === "mac"\) return event\.metaKey/.test(searchHotkey) && /event\.key\.toLowerCase\(\) [!=]== "f"/.test(searchHotkey),
  "src/components/search/search-hotkey.tsx",
  /matchesAppSearchShortcut/,
  "macOS needs Command+F as an app-search shortcut",
);
check(
  "macOS fullscreen window wording",
  /"Exit fullscreen"\s*:\s*"Enter fullscreen"/.test(windowContract),
  "src/lib/window.ts",
  /windowZoomLabel/,
  "the macOS green control must announce fullscreen rather than maximize",
);
check(
  "macOS window keyboard contracts",
  /"Meta\+W"/.test(windowContract) &&
    /"Meta\+M"/.test(windowContract) &&
    /"Control\+Meta\+F"/.test(windowContract) &&
    /aria-keyshortcuts=\{shortcut\}/.test(windowControls),
  "src/chrome/window-controls.tsx",
  /aria-keyshortcuts/,
  "custom window controls need their standard macOS shortcuts",
);
check(
  "resize affordances stay assistive-technology neutral",
  /<div aria-hidden="true" className="pointer-events-none fixed inset-0 z-\[115\]">/.test(windowResizeEdges),
  "src/chrome/window-resize-edges.tsx",
  /WindowResizeEdges/,
  "invisible pointer-only resize edges must not appear as unnamed controls",
);
check(
  "mineral monochrome core palette tokens",
  [
    "--color-canvas: #0a0b0d",
    "--color-surface: #111214",
    "--color-elevated: #18191c",
    "--color-raised: #242529",
    "--color-ink: #f4f2ed",
    "--color-ink-muted: #a8aaad",
    "--color-ink-subtle: #8d9096",
    "rgb(75 77 80",
  ].every((token) => indexCss.includes(token)),
  "src/index.css",
  /@theme/,
  "core Mineral Monochrome palette tokens must stay defined in src/index.css",
);
check(
  "mobile typography M3 utilities present",
  [
    "type-micro",
    "type-caption",
    "type-footnote",
    "type-callout",
    "type-body",
    "type-title-3",
    "type-title-2",
    "type-title-1",
    "type-display",
  ].every((u) => new RegExp(`@utility\\s+${u}\\b`).test(indexCss)),
  "src/index.css",
  /@utility\s+type-/,
  "all 9 Material 3 typography utilities (type-*) must stay defined in src/index.css",
);
check(
  "brand source icon assets exist",
  fs.existsSync(path.join(projectRoot, "src/assets/brand/vayra/vayra-icon-source.svg")) &&
    fs.existsSync(path.join(projectRoot, "src/assets/brand/vayra/vayra-icon-source-1024.png")),
  "package.json",
  /vayra/,
  "canonical VAYRA brand icon sources must exist in src/assets/brand/vayra/",
);
check(
  "no duplicate claude skills directory",
  !fs.existsSync(path.join(projectRoot, ".claude/skills")),
  ".claude/settings.json",
  /./,
  "do not create a divergent .claude/skills copy",
);
check(
  "native search cancel button suppressed globally",
  /input\[type="search"\]::-webkit-search-cancel-button[\s\S]*?appearance:\s*none/.test(indexCss),
  "src/index.css",
  /focus-visible/,
  "hide native WebKit search cancel button globally to prevent duplicate clear buttons",
);
checks.push("AGENTS.md links resolve to existing files");
if (!fs.existsSync(path.join(projectRoot, "AGENTS.md"))) {
  failures.push("AGENTS.md:1 - AGENTS.md is missing");
} else {
  const agentsMd = read("AGENTS.md");
  for (const [, target] of agentsMd.matchAll(/\[[^\]]+\]\(([^)#]+)(?:#[^)]+)?\)/g)) {
    if (/^https?:\/\//i.test(target)) continue;
    if (!fs.existsSync(path.join(projectRoot, target))) {
      failures.push(`AGENTS.md:1 - broken local markdown link: ${target}`);
    }
  }
}

const debt = {
  nonSemanticClick: [],
  autoFocus: [],
  transitionAll: [],
  undersizedMobileButton: [],
  narrowDiacriticRegex: [],
};

let scannedFiles = 0;
let scannedMobileFiles = 0;
for (const absolute of sourceFiles(sourceRoot)) {
  scannedFiles++;
  if (absolute.startsWith(mobileRoot)) scannedMobileFiles++;
  const relative = path.relative(projectRoot, absolute);
  const text = fs.readFileSync(absolute, "utf8");

  for (const match of text.matchAll(/(?:transition-all|transition\s*:\s*all\b)/g)) {
    debt.transitionAll.push(`${relative}:${text.slice(0, match.index).split("\n").length}`);
  }
  if (!relative.endsWith(".test.ts") && !relative.endsWith(".test.tsx")) {
    for (const match of text.matchAll(/\[\\u0300-\\u036f\]/g)) {
      debt.narrowDiacriticRegex.push(`${relative}:${text.slice(0, match.index).split("\n").length}`);
    }
  }

  if (!absolute.endsWith(".tsx")) continue;
  const source = ts.createSourceFile(absolute, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source);
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
      const names = new Set(attributes.map((attribute) => attribute.name.getText(source)));
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      if ((tag === "div" || tag === "span") && names.has("onClick")) {
        debt.nonSemanticClick.push(`${relative}:${line}`);
      }
      if (names.has("autoFocus")) debt.autoFocus.push(`${relative}:${line}`);
      if ((tag === "button" || tag === "input") && absolute.startsWith(mobileRoot)) {
        const clsAttr = attributes.find((a) => a.name.getText(source) === "className");
        const clsText = clsAttr?.initializer?.getText(source) ?? "";
        if (/\bh-[5678]\b/.test(clsText) && !/\b(?:min-h-1[12]|h-1[12])\b/.test(clsText)) {
          debt.undersizedMobileButton.push(`${relative}:${line}`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

const debtBudgets = {
  nonSemanticClick: 25,
  autoFocus: 30,
  transitionAll: 0,
  undersizedMobileButton: 1,
  narrowDiacriticRegex: 4,
};

for (const [key, budget] of Object.entries(debtBudgets)) {
  const entries = debt[key];
  checks.push(`progressive ${key} budget`);
  if (entries.length > budget) {
    failures.push(`${entries[budget] ?? "src:1"} - ${key} debt increased (${entries.length} > ${budget})`);
  }
}

checks.push("scanned source and mobile files non-empty");
if (scannedFiles === 0) failures.push("src/:1 - zero source files scanned");
if (scannedMobileFiles === 0) failures.push("src/mobile/:1 - zero mobile files scanned");

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}

console.log(`Design checklist: ${checks.length}/${checks.length} controls passed.`);
console.log(
  `Progressive debt: ${debt.nonSemanticClick.length} non-semantic click targets, ${debt.autoFocus.length} autofocus uses, ${debt.transitionAll.length} transition-all uses.`,
);

// Contrast check for the design tokens in src/app/globals.css.
//   node docs/ui/contrast-check.mjs          (exit 1 on any failure)
// Parses the light :root block and both dark blocks, checks that the two dark copies are
// identical, resolves var() references and checks every text / UI pair below against WCAG 2.2 AA.
import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "../../src/app/globals.css"), "utf8");

function block(startPattern) {
  const i = css.search(startPattern);
  if (i < 0) throw new Error(`block not found: ${startPattern}`);
  const open = css.indexOf("{", i);
  let depth = 0;
  for (let j = open; j < css.length; j++) {
    if (css[j] === "{") depth++;
    else if (css[j] === "}" && --depth === 0) return css.slice(open + 1, j);
  }
  throw new Error("unbalanced");
}
function tokens(text) {
  const out = {};
  for (const m of text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}
const light = tokens(block(/^:root\s*\{/m));
const darkMedia = tokens(block(/:root:not\(\[data-theme="light"\]\)\s*\{/));
const darkAttr = tokens(block(/^:root\[data-theme="dark"\]\s*\{/m));

let failures = 0;
const a = JSON.stringify(Object.entries(darkMedia).sort()), b = JSON.stringify(Object.entries(darkAttr).sort());
if (a !== b) {
  failures++;
  console.log("FAIL dark token copies differ:");
  for (const k of new Set([...Object.keys(darkMedia), ...Object.keys(darkAttr)])) if (darkMedia[k] !== darkAttr[k]) console.log(`  ${k}: media=${darkMedia[k]} attr=${darkAttr[k]}`);
}

const lum = (hex) => {
  let h = hex.replace("#", "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  const c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (x, y) => {
  const [p, q] = [lum(x), lum(y)].sort((m, n) => n - m);
  return (p + 0.05) / (q + 0.05);
};

// [foreground, background, minimum, what]
const TEXT = 4.5, UI = 3;
const pairs = [
  ["ink", "paper", TEXT, "body text"],
  ["ink", "surface", TEXT, "panel text"],
  ["ink", "surface-sunken", TEXT, "group headers, hovered rows"],
  ["ink-dim", "paper", TEXT, "secondary text on paper / field placeholder"],
  ["ink-dim", "surface", TEXT, "secondary text in panels"],
  ["ink-dim", "surface-sunken", TEXT, "secondary text in expanded rows"],
  ["link", "paper", TEXT, "links"],
  ["link", "surface", TEXT, "links in panels"],
  ["link", "surface-sunken", TEXT, "links in expanded rows"],
  ["ink-inverse", "ink", TEXT, "primary button, skip link"],
  ["ok", "ok-bg", TEXT, "passed / running"],
  ["ok", "surface", TEXT, "completed pill, saved"],
  ["ok", "paper", TEXT, "ok text on paper"],
  ["warn", "warn-bg", TEXT, "warning / weak header"],
  ["warn", "surface", TEXT, "warn metric"],
  ["ink", "warn-bg", TEXT, "warning box text"],
  ["danger", "danger-bg", TEXT, "failed / missing / error box"],
  ["danger", "surface", TEXT, "bad values, field errors"],
  ["danger", "paper", TEXT, "bad values on paper"],
  ["ink", "danger-bg", TEXT, "state-error body text"],
  ["info", "info-bg", TEXT, "method badge"],
  ["violet", "violet-bg", TEXT, "visual badge"],
  ["code-ink", "code-bg", TEXT, "code blocks, evidence"],
  ["sev-critical-fg", "sev-critical-bg", TEXT, "critical badge"],
  ["sev-serious-fg", "sev-serious-bg", TEXT, "serious badge"],
  ["sev-moderate-fg", "sev-moderate-bg", TEXT, "moderate badge"],
  ["sev-minor-fg", "sev-minor-bg", TEXT, "minor badge"],
  ["sev-info-fg", "surface", TEXT, "info badge (transparent) on surface"],
  ["sev-info-fg", "paper", TEXT, "info badge (transparent) on paper"],
  ["sev-info-fg", "surface-sunken", TEXT, "info badge in expanded row"],
  ["line-strong", "paper", UI, "form-control border on paper"],
  ["line-strong", "surface", UI, "form-control border in panels"],
  ["focus", "paper", UI, "focus ring on paper"],
  ["focus", "surface", UI, "focus ring in panels"],
  ["focus", "surface-sunken", UI, "focus ring in expanded rows"],
  ["ink", "surface", UI, "active tab / selected borders"],
  ["sev-critical-fill", "surface", UI, "severity bar: critical segment"],
  ["sev-serious-fill", "surface", UI, "severity bar: serious segment"],
  ["ok", "track", UI, "progress bar fill on track"],
];
// Graphical, supplementary (always paired with a text legend) — reported, not enforced.
const supplementary = [
  ["sev-moderate-fill", "surface"],
  ["sev-minor-fill", "surface"],
  ["sev-info-fill", "surface"],
  ["sev-critical-fill", "sev-serious-fill"],
  ["sev-serious-fill", "sev-moderate-fill"],
  ["sev-moderate-fill", "sev-minor-fill"],
  ["sev-minor-fill", "sev-info-fill"],
];

function resolve(theme, name, seen = 0) {
  let v = theme[`--${name}`] ?? light[`--${name}`];
  if (!v) throw new Error(`token --${name} missing`);
  const m = v.match(/^var\(--([\w-]+)\)$/);
  if (m && seen < 5) return resolve(theme, m[1], seen + 1);
  return v;
}

for (const [label, theme] of [["light", light], ["dark", { ...light, ...darkMedia }]]) {
  console.log(`\n## ${label}`);
  for (const [fg, bg, min, what] of pairs) {
    const f = resolve(theme, fg), g = resolve(theme, bg);
    const r = ratio(f, g);
    const ok = r >= min;
    if (!ok) failures++;
    console.log(`${ok ? "ok  " : "FAIL"} ${r.toFixed(2).padStart(5)} ≥ ${min}  ${fg} ${f} on ${bg} ${g}  (${what})`);
  }
  console.log("  supplementary graphics (paired with text legend):");
  for (const [x, y] of supplementary) {
    const r = ratio(resolve(theme, x), resolve(theme, y));
    console.log(`       ${r.toFixed(2).padStart(5)}  ${x} vs ${y}`);
  }
}
console.log(failures ? `\n${failures} failure(s)` : "\nAll pairs pass.");
process.exit(failures ? 1 : 0);

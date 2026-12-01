// UI audit: axe-core (WCAG 2.2 A/AA tags), horizontal-overflow check, keyboard focus pass and
// screenshots, for every main page in light and dark at 1400px and 390px.
//
//   node docs/ui/audit.mjs --base http://localhost:3201 --run <runId> --tag after [--shots]
//
// Writes docs/ui/audit-<tag>.json and (with --shots) docs/ui/screenshots/<tag>-<page>-<theme>-<width>.png.
// Uses the pre-installed `playwright` and `@axe-core/playwright` packages.
import { chromium } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";
import { mkdirSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const here = dirname(fileURLToPath(import.meta.url));
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : def;
};
const BASE = arg("base", "http://localhost:3201");
const RUN = arg("run");
const TAG = arg("tag", "after");
const SHOTS = process.argv.includes("--shots");
const shotDir = join(here, "screenshots");
mkdirSync(shotDir, { recursive: true });

const RUN_TABS = ["Overview", "Map", "Pages", "Forms", "Log", "Exports"];
const pages = [
  { id: "new-run", path: "/" },
  { id: "runs", path: "/runs" },
  ...(RUN ? RUN_TABS.map((t) => ({ id: `run-${t.toLowerCase()}`, path: `/runs/${RUN}`, tab: t })) : []),
  { id: "classic", path: "/classic" },
];
// Screenshots for these page ids only (keeps the folder small).
const SHOT_IDS = new Set(["new-run", "runs", "run-overview", "run-map", "run-pages", "classic"]);
const MOBILE_SHOT_IDS = new Set(["new-run", "runs", "run-overview"]);

async function open(page, p) {
  await page.goto(BASE + p.path, { waitUntil: "load" });
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
  if (p.tab) {
    await page.getByRole("tab", { name: new RegExp(`^${p.tab}`) }).click();
    await page.waitForTimeout(p.tab === "Map" ? 1500 : 400);
  } else {
    await page.waitForTimeout(300);
  }
}

async function keyboardPass(page, max = 60) {
  const stops = [];
  await page.keyboard.press("Tab");
  for (let i = 0; i < max; i++) {
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const name = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || "").trim().slice(0, 40);
      const visibleRing = (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) >= 2) || (cs.boxShadow && cs.boxShadow !== "none");
      return { tag: el.tagName.toLowerCase(), name, visibleRing, onScreen: r.width > 0 && r.height > 0, cls: el.className?.toString?.().slice(0, 40) ?? "" };
    });
    if (!info) break;
    const key = `${info.tag}|${info.name}|${info.cls}`;
    if (stops.length && stops[0].key === key) break; // wrapped around
    stops.push({ key, ...info });
    await page.keyboard.press("Tab");
  }
  return stops.map(({ key, ...s }) => s);
}

const browser = await chromium.launch();
const report = { base: BASE, run: RUN, tag: TAG, at: new Date().toISOString(), results: [] };
for (const theme of ["light", "dark"]) {
  for (const width of [1400, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, deviceScaleFactor: 1, colorScheme: theme });
    const page = await context.newPage();
    for (const p of pages) {
      await open(page, p);
      const entry = { page: p.id, theme, width };
      entry.overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (width === 1400) {
        const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
        entry.violations = axe.violations.map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          nodes: v.nodes.length,
          targets: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
          summary: v.nodes[0]?.failureSummary?.split("\n").slice(0, 3).join(" "),
        }));
        entry.counts = entry.violations.reduce((a, v) => ((a[v.impact] = (a[v.impact] ?? 0) + 1), a), {});
        if (theme === "light" && !p.tab) entry.keyboard = await keyboardPass(page);
        if (theme === "light" && p.tab === "Overview") entry.keyboard = await keyboardPass(page, 40);
      }
      if (SHOTS && (width === 1400 ? SHOT_IDS.has(p.id) : MOBILE_SHOT_IDS.has(p.id))) {
        await page.screenshot({ path: join(shotDir, `${TAG}-${p.id}-${theme}-${width}.png`), fullPage: width === 390 || p.id !== "run-map" });
      }
      report.results.push(entry);
      const c = entry.counts ? JSON.stringify(entry.counts) : "";
      console.log(`${theme.padEnd(5)} ${String(width).padEnd(4)} ${p.id.padEnd(14)} overflowX=${entry.overflowX} ${c}`);
    }
    await context.close();
  }
}
await browser.close();
writeFileSync(join(here, `audit-${TAG}.json`), JSON.stringify(report, null, 2));

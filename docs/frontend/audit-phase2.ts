// axe audit of the frontend's Phase 2 surfaces, complementing docs/ui/audit.mjs (which covers
// the Phase 1 tabs): every dashboard tab of a real run, Settings, New run and (dev server only)
// the dev preview with its rows expanded. Light and dark, 1400px and 390px; also checks
// horizontal overflow and the tabs widget's arrow-key navigation.
//
//   npx tsx docs/frontend/audit-phase2.ts --base http://localhost:3202 --run <runId> [--dev]
import { chromium, type Page } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";

const arg = (name: string, def?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : def;
};
const BASE = arg("base", "http://localhost:3202")!;
const RUN = arg("run");
const DEV = process.argv.includes("--dev");

type Target = { id: string; path: string; tab?: string; prepare?: (p: Page) => Promise<void> };

async function expandFirst(p: Page) {
  const toggle = p.locator("tr.finding-row button[aria-expanded]").first();
  if (await toggle.count()) await toggle.click();
  const failed = p.locator("details.rx-test:has(.test-status.failed) summary").first();
  if (await failed.count()) await failed.click();
}

async function main() {
  const browser = await chromium.launch();
  const targets: Target[] = [
    { id: "new-run", path: "/" },
    { id: "settings", path: "/settings" },
  ];
  if (DEV) targets.push({ id: "dev-results", path: "/dev/results", prepare: expandFirst });
  if (RUN) {
    const page = await browser.newPage();
    await page.goto(`${BASE}/runs/${RUN}`, { waitUntil: "networkidle" });
    await page.getByRole("tab").first().waitFor();
    const names = (await page.getByRole("tab").allTextContents()).map((t) => t.replace(/\s*\(.*$/, "").replace(" •", "").trim());
    await page.close();
    for (const tab of names) targets.push({ id: `run-${tab.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, path: `/runs/${RUN}`, tab, prepare: expandFirst });
  }

  const lines: string[] = [];
  let bad = 0;
  for (const theme of ["light", "dark"] as const) {
    for (const width of [1400, 390]) {
      const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, deviceScaleFactor: 1, colorScheme: theme });
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(e.message));
      for (const t of targets) {
        await page.goto(BASE + t.path, { waitUntil: "load" });
        await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
        if (t.tab) {
          await page.getByRole("tab", { name: new RegExp(`^${t.tab.replace(/[.*+?^${}()|[\]\\&]/g, "\\$&")}`) }).click();
          await page.waitForTimeout(t.tab === "Map" ? 1500 : 500);
        }
        await t.prepare?.(page);
        await page.waitForTimeout(200);
        const res = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
        const count = (impact: string) => res.violations.filter((v) => v.impact === impact).length;
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        const serious = count("critical") + count("serious");
        if (serious || overflow > 0) bad++;
        lines.push(
          `${serious || overflow > 0 ? "FAIL" : "OK  "} ${theme.padEnd(5)} ${String(width).padStart(4)} ${t.id.padEnd(26)} critical/serious/moderate/minor ${count("critical")}/${count("serious")}/${count("moderate")}/${count("minor")} overflow ${overflow}px` +
            (res.violations.length ? `  [${res.violations.map((v) => `${v.id}(${v.impact})×${v.nodes.length}`).join(", ")}]` : "")
        );
        if (process.argv.includes("--verbose"))
          for (const v of res.violations.filter((v) => v.impact === "serious" || v.impact === "critical"))
            for (const n of v.nodes.slice(0, 6)) lines.push(`       ${v.id}: ${n.target.join(" ")} — ${(n.failureSummary ?? "").split("\n").slice(1, 2).join(" ").trim()}`);
      }
      if (errors.length) {
        bad++;
        lines.push(`FAIL ${theme} ${width} console errors: ${errors.slice(0, 5).join(" | ")}`);
      }
      // Tabs widget: ArrowRight moves selection and focus, End jumps to the last tab.
      if (RUN && theme === "light" && width === 1400) {
        await page.goto(`${BASE}/runs/${RUN}`, { waitUntil: "networkidle" });
        const first = page.getByRole("tab").first();
        await first.focus();
        await page.keyboard.press("ArrowRight");
        const second = await page.evaluate(() => document.activeElement?.getAttribute("aria-selected"));
        await page.keyboard.press("End");
        const lastSelected = await page.getByRole("tab").last().getAttribute("aria-selected");
        const panel = await page.getByRole("tabpanel").getAttribute("aria-labelledby");
        const ok = second === "true" && lastSelected === "true" && !!panel;
        if (!ok) bad++;
        lines.push(`${ok ? "OK  " : "FAIL"} tabs: ArrowRight selects+focuses the next tab, End the last; tabpanel aria-labelledby=${panel}`);
      }
      await ctx.close();
    }
  }
  await browser.close();
  console.log(lines.join("\n"));
  console.log(bad ? `\n${bad} problem(s)` : "\nNo serious/critical axe violations, no overflow, no console errors.");
  process.exit(bad ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});

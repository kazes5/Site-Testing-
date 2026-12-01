// Screenshots docs/ui/specimen.html (1400px and 390px) and runs axe on it.
//   node docs/ui/specimen-check.mjs
import { chromium } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";
import { dirname, join } from "path";
import { fileURLToPath, pathToFileURL } from "url";

const here = dirname(fileURLToPath(import.meta.url));
const url = pathToFileURL(join(here, "specimen.html")).href;
const browser = await chromium.launch();
let bad = 0;
for (const width of [1400, 390]) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, colorScheme: "light" });
  const page = await context.newPage();
  await page.goto(url);
  const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  console.log(`specimen ${width}px overflowX=${overflowX} violations=${axe.violations.length}`);
  for (const v of axe.violations) {
    if (["serious", "critical"].includes(v.impact)) bad++;
    console.log(`  ${v.impact} ${v.id} ×${v.nodes.length}: ${v.nodes.slice(0, 4).map((n) => n.target.join(" ")).join(" ; ")}`);
    console.log(`     ${v.nodes[0]?.failureSummary?.split("\n").slice(1, 2).join(" ")}`);
  }
  await page.screenshot({ path: join(here, "screenshots", `specimen-${width}.png`), fullPage: true });
  await context.close();
}
await browser.close();
process.exit(bad ? 1 : 0);

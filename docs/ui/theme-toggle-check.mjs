// Checks the theme toggle against a running app (default http://localhost:3201):
// - choosing light/dark sets data-theme on <html> and persists in localStorage; system clears both
// - after a reload the stored theme is already applied on the first animation frame (before first
//   paint) and also with every Next.js script blocked, i.e. by the inline head script alone
// - both directions: OS light → forced dark, OS dark → forced light
// - axe (all rules) on the top bar in each state; screenshots of the top bar.
//   node docs/ui/theme-toggle-check.mjs [baseUrl]
import { chromium } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";
import { writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const here = dirname(fileURLToPath(import.meta.url));
const base = process.argv[2] ?? "http://localhost:3201";
const LIGHT_BG = "rgb(246, 246, 243)";
const DARK_BG = "rgb(18, 20, 23)";
const log = [];
let failures = 0;
const check = (ok, msg) => {
  log.push(`${ok ? "ok  " : "FAIL"} ${msg}`);
  if (!ok) failures++;
};

// Records the body background on the first animation frame (runs before the first paint).
const FIRST_FRAME = () => {
  requestAnimationFrame(() => {
    window.__firstFrame = {
      theme: document.documentElement.getAttribute("data-theme"),
      bg: document.body ? getComputedStyle(document.body).backgroundColor : null,
    };
  });
};

const browser = await chromium.launch();
for (const [os, forced, osBg, forcedBg] of [
  ["light", "dark", LIGHT_BG, DARK_BG],
  ["dark", "light", DARK_BG, LIGHT_BG],
]) {
  const ctx = await browser.newContext({ colorScheme: os, viewport: { width: 1400, height: 900 } });
  await ctx.addInitScript(FIRST_FRAME);
  const page = await ctx.newPage();
  await page.goto(`${base}/runs`, { waitUntil: "networkidle" });
  const select = page.getByLabel("Theme");
  check((await select.inputValue()) === "system", `[OS ${os}] default choice is System`);
  check((await page.evaluate(() => document.documentElement.getAttribute("data-theme"))) === null, `[OS ${os}] no data-theme by default`);
  check((await page.evaluate(() => getComputedStyle(document.body).backgroundColor)) === osBg, `[OS ${os}] follows the OS (${osBg})`);
  let axe = await new AxeBuilder({ page }).include("header.topnav").analyze();
  check(axe.violations.length === 0, `[OS ${os}] axe on the top bar, system theme: ${axe.violations.map((v) => v.id).join(", ") || "0 violations"}`);

  await select.selectOption(forced);
  check((await page.evaluate(() => document.documentElement.getAttribute("data-theme"))) === forced, `[OS ${os}] choosing ${forced} sets data-theme="${forced}"`);
  check((await page.evaluate(() => localStorage.getItem("se-theme"))) === forced, `[OS ${os}] choice stored in localStorage`);
  check((await page.evaluate(() => getComputedStyle(document.body).backgroundColor)) === forcedBg, `[OS ${os}] background switches to ${forcedBg}`);
  axe = await new AxeBuilder({ page }).include("header.topnav").analyze();
  check(axe.violations.length === 0, `[OS ${os}] axe on the top bar, ${forced} theme: ${axe.violations.map((v) => v.id).join(", ") || "0 violations"}`);
  await page.locator("header.topnav").screenshot({ path: join(here, "screenshots", `theme-toggle-${forced}.png`) });

  for (const path of ["/runs", "/", "/settings"]) {
    await page.goto(`${base}${path}`, { waitUntil: "load" });
    const ff = await page.evaluate(() => window.__firstFrame);
    check(ff?.theme === forced && ff?.bg === forcedBg, `[OS ${os}] reload ${path}: first frame already ${forced} (data-theme=${ff?.theme}, bg=${ff?.bg})`);
    check((await page.getByLabel("Theme").inputValue()) === forced, `[OS ${os}] reload ${path}: control shows ${forced}`);
  }

  // Inline head script alone: block every Next.js script and reload.
  await page.route("**/_next/static/**/*.js", (r) => r.abort());
  await page.goto(`${base}/runs`, { waitUntil: "load" });
  check(
    (await page.evaluate(() => [document.documentElement.getAttribute("data-theme"), getComputedStyle(document.body).backgroundColor].join(" "))) === `${forced} ${forcedBg}`,
    `[OS ${os}] with all app JS blocked the stored ${forced} theme is still applied (head script)`
  );
  await page.unroute("**/_next/static/**/*.js");

  await page.goto(`${base}/runs`, { waitUntil: "networkidle" });
  await page.getByLabel("Theme").selectOption("system");
  check((await page.evaluate(() => [document.documentElement.getAttribute("data-theme"), localStorage.getItem("se-theme")].join("|"))) === "|", `[OS ${os}] System clears data-theme and the stored value`);
  await page.reload({ waitUntil: "load" });
  const ff = await page.evaluate(() => window.__firstFrame);
  check(ff?.theme === null && ff?.bg === osBg, `[OS ${os}] after System + reload, first frame follows the OS (${ff?.bg})`);

  // Storage blocked: the control still works for the page view and nothing throws.
  const ctx2 = await browser.newContext({ colorScheme: os });
  await ctx2.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new Error("blocked"); } });
  });
  const p2 = await ctx2.newPage();
  const errors = [];
  p2.on("pageerror", (e) => errors.push(e.message));
  await p2.goto(`${base}/runs`, { waitUntil: "networkidle" });
  await p2.getByLabel("Theme").selectOption(forced);
  check(
    (await p2.evaluate(() => document.documentElement.getAttribute("data-theme"))) === forced && errors.length === 0,
    `[OS ${os}] with localStorage throwing, the toggle still applies ${forced} and no page error (${errors.join("; ") || "none"})`
  );
  await ctx2.close();
  await ctx.close();
}
// Phone width: the top bar wraps, no horizontal scroll, the select keeps its target size.
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const box = await page.getByLabel("Theme").boundingBox();
  check(overflow <= 0 && (box?.height ?? 0) >= 24, `390px: overflowX=${overflow}, select height=${box?.height}`);
  await page.locator("header.topnav").screenshot({ path: join(here, "screenshots", "theme-toggle-390.png") });
  await ctx.close();
}
await browser.close();
const text = `Theme toggle check against ${base} (${new Date().toISOString().slice(0, 10)})\n${log.join("\n")}\nfailures: ${failures}\n`;
writeFileSync(join(here, "theme-toggle-check.txt"), text);
console.log(text);
process.exit(failures ? 1 : 0);

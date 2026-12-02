// responsive: a site action on discover. Reopens up to `maxPages` mapped pages at phone,
// tablet and desktop sizes in every installed browser (Chromium always; Firefox and WebKit
// when `npx playwright install firefox webkit` has been run), and records horizontal
// overflow, script errors and a viewport screenshot per cell. Pure logic:
// src/lib/checks/responsive.ts.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import * as playwright from "playwright";
import type { Browser } from "playwright";
import type { BrowserName, ResponsiveCell, ResponsiveData } from "../results";
import type { Sitemap } from "../../types";
import { DEVICES, availableBrowsers, cellFromError, redactMessage, responsiveFindings } from "../../checks/responsive";
import { authContextOptions, prepareContext } from "../../browserContext";
import { GUARDED_CONTEXT_OPTIONS, RequestGuard } from "../../safety/requestGuard";
import { redactUrl } from "../../safety/redact";
import type { ActionDefinition } from "../types";

export interface ResponsiveOptions {
  maxPages: number;
  browsers: string[];
}

const BROWSERS: BrowserName[] = ["chromium", "firefox", "webkit"];

const MEASURE = `(() => {
  const de = document.documentElement;
  const cw = de.clientWidth;
  const sel = (el) => {
    let s = el.tagName.toLowerCase();
    if (el.id) return s + '#' + el.id;
    const cls = Array.from(el.classList).slice(0, 2);
    return cls.length ? s + '.' + cls.join('.') : s;
  };
  const offenders = Array.from(document.body ? document.body.querySelectorAll('*') : [])
    .map((el) => ({ el, right: el.getBoundingClientRect().right }))
    .filter((x) => x.right > cw + 1)
    .sort((a, b) => b.right - a.right)
    .slice(0, 3)
    .map((x) => sel(x.el));
  return { overflowPx: Math.max(0, Math.round(Math.max(de.scrollWidth, document.body ? document.body.scrollWidth : 0) - cw)), offenders };
})()`;

function installed(b: BrowserName): boolean {
  try {
    return fs.existsSync(playwright[b].executablePath());
  } catch {
    return false;
  }
}

function loadPages(runDir: string): { pageId: string; url: string }[] {
  const file = path.join(runDir, "sitemap.json");
  if (!fs.existsSync(file)) return [];
  const sm = JSON.parse(fs.readFileSync(file, "utf-8")) as Sitemap;
  return sm.pages.filter((p) => p.status > 0 && p.status < 400).map((p) => ({ pageId: p.id, url: p.finalUrl ?? p.url }));
}

export const responsiveAction: ActionDefinition<ResponsiveOptions, ResponsiveData> = {
  id: "responsive",
  label: "Responsive & cross-browser",
  description:
    "Reopens mapped pages at phone, tablet and desktop sizes in Chromium, plus Firefox and WebKit when installed, and flags pages that scroll sideways, script errors that happen in only one browser, and pages that fail to load. Saves a screenshot of each.",
  category: "Non-functional",
  kind: "site",
  risk: "passive",
  dependsOn: ["discover"],
  defaultOptions: { maxPages: 10, browsers: ["chromium", "firefox", "webkit"] },
  parseOptions(raw) {
    const o = { ...this.defaultOptions, ...((raw as object) ?? {}) } as ResponsiveOptions;
    if (!Number.isInteger(o.maxPages) || o.maxPages < 1 || o.maxPages > 100) throw new Error("maxPages must be 1–100");
    if (!Array.isArray(o.browsers) || !o.browsers.every((b) => BROWSERS.includes(b as BrowserName)))
      throw new Error("browsers must be a list of chromium, firefox, webkit");
    return o;
  },

  async run(ctx, opts) {
    const { browsers, skipped } = availableBrowsers(opts.browsers as BrowserName[], installed);
    for (const s of skipped) ctx.log("warn", `Skipping ${s.browser}: ${s.reason}`);
    const pages = loadPages(ctx.runDir).slice(0, opts.maxPages);
    const shotsDir = path.join(ctx.actionDir, "shots");
    fs.mkdirSync(shotsDir, { recursive: true });
    const cells: ResponsiveCell[] = [];
    const total = pages.length * DEVICES.length * browsers.length;
    let done = 0;
    ctx.progress(0, total, `${pages.length} page(s) × ${DEVICES.length} sizes × ${browsers.length} browser(s)`);
    const guard = new RequestGuard({
      mode: "read-only",
      origins: [new URL(ctx.url).origin],
      onBlocked: (info) => ctx.emit({ type: "request_blocked", actionId: ctx.actionId, method: info.method, url: info.url, reason: info.reason ?? "" }),
    });

    for (const browserName of browsers) {
      let browser: Browser;
      try {
        browser = browserName === "chromium" ? await ctx.launchBrowser() : await playwright[browserName].launch({ headless: ctx.settings.headless });
      } catch (err) {
        ctx.log("warn", `Could not start ${browserName}: ${redactMessage(String(err))}`);
        skipped.push({ browser: browserName, reason: "failed to start" });
        done += pages.length * DEVICES.length;
        continue;
      }
      try {
        for (const device of DEVICES) {
          const context = await prepareContext(
            await browser.newContext({ ...GUARDED_CONTEXT_OPTIONS, ...authContextOptions(ctx.settings), viewport: { width: device.width, height: device.height } })
          );
          await guard.install(context);
          try {
            for (const p of pages) {
              if (ctx.signal.aborted) throw new Error("Run cancelled");
              const base = { pageId: p.pageId, url: redactUrl(p.url), browser: browserName, device: device.name };
              const page = await context.newPage();
              const jsErrors: string[] = [];
              page.on("pageerror", (e) => {
                if (jsErrors.length < 5) jsErrors.push(redactMessage(e.message));
              });
              try {
                await page.goto(p.url, { waitUntil: "load", timeout: 15_000 });
                const m = (await page.evaluate(MEASURE)) as { overflowPx: number; offenders: string[] };
                const file = path.join(shotsDir, `${crypto.createHash("sha1").update(p.url).digest("hex").slice(0, 10)}-${browserName}-${device.name}.png`);
                await page.screenshot({ path: file });
                cells.push({ ...base, overflowPx: m.overflowPx, offenders: m.offenders, jsErrors, screenshot: path.relative(ctx.runDir, file).split(path.sep).join("/") });
              } catch (err) {
                if (ctx.signal.aborted) throw err;
                cells.push(cellFromError(base, err));
              } finally {
                await page.close().catch(() => undefined);
              }
              ctx.progress(++done, total, `${device.name} · ${browserName}`);
            }
          } finally {
            await context.close().catch(() => undefined);
          }
        }
      } finally {
        await browser.close().catch(() => undefined);
      }
    }

    for (const f of responsiveFindings(cells)) ctx.finding(f);
    return { browsers: browsers.filter((b) => !skipped.some((s) => s.browser === b)), skippedBrowsers: skipped, devices: DEVICES, cells };
  },

  summarize(d) {
    const pages = new Set(d.cells.map((c) => c.pageId));
    const overflowing = new Set(d.cells.filter((c) => c.overflowPx > 1).map((c) => c.pageId));
    return {
      score: pages.size ? Math.round(((pages.size - overflowing.size) / pages.size) * 100) : undefined,
      metrics: [
        { label: "Pages × sizes × browsers", value: d.cells.length },
        { label: "Overflowing pages", value: overflowing.size, tone: overflowing.size ? "warn" : "good" },
        { label: "Browsers", value: d.browsers.join(", ") || "none", tone: d.skippedBrowsers.length ? "warn" : "good" },
      ],
    };
  },
};

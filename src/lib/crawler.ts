import { chromium, Page } from "playwright";
import fs from "fs";
import path from "path";
import { ElementRecord, PageRecord, Sitemap, ExploreEvent } from "./types";
import { dismissCookieBanner } from "./cookieBanner";
import type { PageCollector } from "./actions/types";

export interface CrawlOptions {
  seedUrl: string;
  maxPages: number;
  maxDepth: number;
  includePatterns?: string[]; // substrings; if set, only matching paths are queued
  excludePatterns?: string[]; // substrings; matching paths are skipped
  runDir: string; // where to write screenshots + sitemap.json
  headless?: boolean; // default true; false = "Watch" mode with a visible browser window
  delayMs?: number; // politeness delay between page loads
  collectors?: PageCollector[]; // per-page checks that share this crawl's page visits
  signal?: AbortSignal; // stops the crawl between pages (run cancelled)
}

function slugify(url: string): string {
  const u = new URL(url);
  const base = (u.pathname === "/" ? "home" : u.pathname)
    .replace(/^\/|\/$/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-") || "home";
  return base.slice(0, 60);
}

function normalize(url: string): string {
  const u = new URL(url);
  u.hash = "";
  if (u.pathname.length > 1 && u.pathname.endsWith("/")) {
    u.pathname = u.pathname.slice(0, -1);
  }
  return u.toString();
}

function isSameOrigin(url: string, origin: string): boolean {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

function matchesFilters(url: string, include?: string[], exclude?: string[]): boolean {
  const pathname = new URL(url).pathname;
  if (exclude?.some((p) => pathname.includes(p))) return false;
  if (include?.length && !include.some((p) => pathname.includes(p))) return false;
  return true;
}

async function extractElements(page: Page): Promise<ElementRecord[]> {
  // Pull interactive elements with accessible names so we get stable, reusable locators.
  return page.evaluate(() => {
    const records: {
      kind: string;
      text: string | null;
      locator: string;
      inputType?: string;
    }[] = [];

    const accessibleName = (el: Element): string | null => {
      const aria = el.getAttribute("aria-label");
      if (aria) return aria.trim();
      const text = (el as HTMLElement).innerText?.trim();
      return text ? text.slice(0, 80) : null;
    };

    document.querySelectorAll("a[href]").forEach((el) => {
      const name = accessibleName(el);
      records.push({
        kind: "link",
        text: name,
        locator: name ? `role=link[name="${name.replace(/"/g, '\\"')}"]` : `a[href="${el.getAttribute("href")}"]`,
      });
    });

    document.querySelectorAll("button, [role=button]").forEach((el) => {
      const name = accessibleName(el);
      records.push({
        kind: "button",
        text: name,
        locator: name ? `role=button[name="${name.replace(/"/g, '\\"')}"]` : "button",
      });
    });

    document.querySelectorAll("input, textarea, select").forEach((el) => {
      const input = el as HTMLInputElement;
      const label =
        input.labels?.[0]?.innerText?.trim() ||
        input.getAttribute("placeholder") ||
        input.getAttribute("name") ||
        null;
      records.push({
        kind: el.tagName.toLowerCase() === "select" ? "select" : "input",
        text: label,
        locator: input.name
          ? `[name="${input.name}"]`
          : label
          ? `[placeholder="${label.replace(/"/g, '\\"')}"]`
          : el.tagName.toLowerCase(),
        inputType: input.type,
      });
    });

    document.querySelectorAll("form").forEach((el, i) => {
      records.push({
        kind: "form",
        text: el.getAttribute("name") || el.id || `form-${i}`,
        locator: el.id ? `#${el.id}` : `form >> nth=${i}`,
      });
    });

    return records;
  }) as unknown as Promise<ElementRecord[]>;
}

async function extractLinks(page: Page, origin: string): Promise<string[]> {
  const hrefs: string[] = await page.evaluate(() =>
    Array.from(document.querySelectorAll("a[href]")).map((a) => (a as HTMLAnchorElement).href)
  );
  const out = new Set<string>();
  for (const href of hrefs) {
    if (!href || href.startsWith("mailto:") || href.startsWith("tel:") || href.startsWith("javascript:")) continue;
    if (isSameOrigin(href, origin)) {
      try {
        out.add(normalize(href));
      } catch {
        /* skip malformed */
      }
    }
  }
  return Array.from(out);
}

export async function crawlSite(
  opts: CrawlOptions,
  onEvent: (event: ExploreEvent) => void
): Promise<Sitemap> {
  const { seedUrl, maxPages, maxDepth, includePatterns, excludePatterns, runDir } = opts;
  const collectors = opts.collectors ?? [];
  // Reassigned once the seed page loads, in case it redirects across a "same site" boundary
  // origin comparison wouldn't otherwise treat as equal (e.g. bare domain -> www subdomain,
  // http -> https). Without this, every link on the redirected page reads as cross-origin,
  // extractLinks returns nothing, and the crawl silently stops after one page.
  let origin = new URL(seedUrl).origin;
  const screenshotsDir = path.join(runDir, "screenshots");
  fs.mkdirSync(screenshotsDir, { recursive: true });

  // Headless by default; "Watch" mode (headless: false) keeps v1's visible browser window.
  const browser = await chromium.launch({ headless: opts.headless ?? true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  const visited = new Set<string>();
  const queue: { url: string; depth: number }[] = [{ url: normalize(seedUrl), depth: 0 }];
  const pages: PageRecord[] = [];

  try {
    while (queue.length > 0 && pages.length < maxPages) {
      if (opts.signal?.aborted) break;
      const { url, depth } = queue.shift()!;
      if (visited.has(url) || depth > maxDepth) continue;
      if (!matchesFilters(url, includePatterns, excludePatterns)) continue;
      visited.add(url);
      onEvent({ type: "page_found", url, depth });

      try {
        if (opts.delayMs && pages.length > 0) await page.waitForTimeout(opts.delayMs);
        const pageCtx = { url, depth, pageId: slugify(url) };
        for (const c of collectors) await c.beforeNavigate?.(page, pageCtx);
        const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20000 });
        if (depth === 0) {
          origin = new URL(page.url()).origin;
        }
        await page.waitForTimeout(500); // let animations/lazy content settle a beat

        if (await dismissCookieBanner(page)) {
          onEvent({ type: "cookie_banner_dismissed", url });
          await page.waitForTimeout(300); // let the banner's exit animation finish
        }

        const id = slugify(url);
        const screenshotPath = path.join(screenshotsDir, `${id}.png`);
        await page.screenshot({ path: screenshotPath, fullPage: true });

        const elements = await extractElements(page);
        const links = await extractLinks(page, origin);
        const title = await page.title();

        const record: PageRecord = {
          id,
          url,
          title,
          status: response?.status() ?? 0,
          screenshotPath,
          depth,
          elements,
          links,
        };
        for (const c of collectors) await c.afterLoad(page, pageCtx);
        pages.push(record);
        onEvent({ type: "page_captured", page: record });

        if (depth < maxDepth) {
          for (const link of links) {
            if (!visited.has(link)) queue.push({ url: link, depth: depth + 1 });
          }
        }
      } catch (err: any) {
        onEvent({ type: "error", url, message: err?.message ?? String(err) });
      }
    }
  } finally {
    await browser.close();
  }

  const sitemap: Sitemap = {
    runId: path.basename(runDir),
    seedUrl,
    crawledAt: new Date().toISOString(),
    pages,
  };
  fs.writeFileSync(path.join(runDir, "sitemap.json"), JSON.stringify(sitemap, null, 2));
  onEvent({ type: "done", sitemap });
  return sitemap;
}

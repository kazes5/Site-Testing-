import { chromium, Page } from "playwright";
import fs from "fs";
import path from "path";
import { DiscoveryInfo, ElementRecord, ExploreEvent, FoundVia, PageRecord, Sitemap, SkipReason, SkippedUrl } from "./types";
import { dismissCookieBanner } from "./cookieBanner";
import { urlTemplate } from "./discovery/urlTemplate";
import { prepareContext } from "./browserContext";
import type { PageCollector } from "./actions/types";
import type { StorageState } from "./auth/store";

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
  /** Extra start URLs, e.g. from sitemap.xml — queued at depth 1 alongside the seed's links. */
  seeds?: { url: string; foundVia: FoundVia }[];
  /** robots.txt check for discovered URLs (the seed itself is always crawled). */
  isAllowed?: (url: string) => boolean;
  /**
   * Dangerous-action check for discovered links (href + link text). Even a plain GET can
   * log a session out or trigger an action ("Sign out" → /logout, "Delete" → /item/5/delete),
   * so matching links are never followed; returns the matched rule, or null when safe.
   */
  isDangerous?: (url: string, label: string | null) => string | null;
  /** At most this many pages per URL template ("/product/:id"). Default 5. */
  maxPerTemplate?: number;
  /** Written into sitemap.json as-is (robots/sitemap summary from the discover action). */
  discovery?: DiscoveryInfo;
  /** Login session (auth profile storageState) for the crawl's browser context. */
  storageState?: StorageState;
}

const MAX_SKIPPED_LISTED = 500;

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

/** Same-document links as normalized URL → first link text seen for it. */
async function extractLinks(page: Page): Promise<Map<string, string | null>> {
  const anchors: [string, string | null][] = await page.evaluate(() =>
    Array.from(document.querySelectorAll("a[href]")).map((a) => {
      const el = a as HTMLAnchorElement;
      const text = (el.getAttribute("aria-label") || el.innerText || el.getAttribute("title") || "").replace(/\s+/g, " ").trim();
      return [el.href, text ? text.slice(0, 120) : null] as [string, string | null];
    })
  );
  const out = new Map<string, string | null>();
  for (const [href, text] of anchors) {
    if (!href || /^(mailto|tel|javascript|data):/i.test(href)) continue;
    try {
      const url = normalize(href);
      if (!out.has(url) || (!out.get(url) && text)) out.set(url, text);
    } catch {
      /* skip malformed */
    }
  }
  return out;
}

interface Known {
  depth: number;
  foundVia: Set<FoundVia>;
  from: string | null;
}

export async function crawlSite(opts: CrawlOptions, onEvent: (event: ExploreEvent) => void): Promise<Sitemap> {
  const { seedUrl, maxPages, maxDepth, includePatterns, excludePatterns, runDir } = opts;
  const collectors = opts.collectors ?? [];
  const maxPerTemplate = opts.maxPerTemplate ?? 5;
  // Reassigned once the seed page loads, in case it redirects across a "same site" boundary
  // origin comparison wouldn't otherwise treat as equal (e.g. bare domain -> www subdomain,
  // http -> https). Without this, every link on the redirected page reads as cross-origin,
  // extractLinks returns nothing, and the crawl silently stops after one page.
  let origin = new URL(seedUrl).origin;
  const screenshotsDir = path.join(runDir, "screenshots");
  fs.mkdirSync(screenshotsDir, { recursive: true });

  // Headless by default; "Watch" mode (headless: false) keeps v1's visible browser window.
  const browser = await chromium.launch({ headless: opts.headless ?? true });
  const context = await prepareContext(await browser.newContext({ viewport: { width: 1280, height: 900 }, ...(opts.storageState ? { storageState: opts.storageState } : {}) }));
  const page = await context.newPage();

  const known = new Map<string, Known>();
  const visited = new Set<string>();
  const queue: { url: string; depth: number }[] = [];
  const templateCounts = new Map<string, number>();
  const usedIds = new Set<string>();
  const skipped: SkippedUrl[] = [];
  let skippedCount = 0;
  const pages: PageRecord[] = [];

  const skip = (url: string, reason: SkipReason, detail?: string) => {
    skippedCount++;
    if (skipped.length < MAX_SKIPPED_LISTED) skipped.push({ url, reason, ...(detail ? { detail } : {}) });
  };

  // Breadth-first: keep the queue ordered by depth (stable), so sitemap URLs (depth 1)
  // interleave with the homepage's links instead of starving them.
  const enqueue = (url: string, depth: number) => {
    let i = queue.length;
    while (i > 0 && queue[i - 1].depth > depth) i--;
    queue.splice(i, 0, { url, depth });
  };

  // Returns true if the URL was queued. Every URL is recorded once in `known`, so the same
  // link found again only adds a "found via" source.
  const consider = (rawUrl: string, depth: number, via: FoundVia, from: string | null, isSeed = false, label: string | null = null): boolean => {
    let url: string;
    try {
      url = normalize(rawUrl);
    } catch {
      return false;
    }
    const existing = known.get(url);
    if (existing) {
      existing.foundVia.add(via);
      return false;
    }
    known.set(url, { depth, foundVia: new Set([via]), from });
    if (!isSeed) {
      if (!isSameOrigin(url, origin)) return false; // external links aren't pages of this site
      if (depth > maxDepth) return skip(url, "max-depth"), false;
      if (!matchesFilters(url, includePatterns, excludePatterns)) return skip(url, "filtered"), false;
      if (opts.isAllowed && !opts.isAllowed(url)) return skip(url, "robots"), false;
      const danger = opts.isDangerous?.(url, label);
      if (danger) return skip(url, "dangerous", danger), false;
    }
    const tpl = urlTemplate(url);
    const n = templateCounts.get(tpl) ?? 0;
    if (!isSeed && n >= maxPerTemplate) return skip(url, "template-limit", tpl), false;
    templateCounts.set(tpl, n + 1);
    enqueue(url, depth);
    return true;
  };

  const uniqueId = (url: string) => {
    const base = slugify(url);
    let id = base;
    for (let i = 2; usedIds.has(id); i++) id = `${base}-${i}`;
    usedIds.add(id);
    return id;
  };

  consider(seedUrl, 0, "seed", null, true);
  let seedsQueued = false;

  try {
    while (queue.length > 0 && pages.length < maxPages) {
      if (opts.signal?.aborted) break;
      const { url, depth } = queue.shift()!;
      if (visited.has(url)) continue;
      visited.add(url);
      onEvent({ type: "page_found", url, depth });

      try {
        if (opts.delayMs && pages.length > 0) await page.waitForTimeout(opts.delayMs);
        const id = uniqueId(url);
        const pageCtx = { url, depth, pageId: id };
        for (const c of collectors) await c.beforeNavigate?.(page, pageCtx);
        const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20000 });
        if (depth === 0) {
          origin = new URL(page.url()).origin;
        }
        await page.waitForTimeout(500); // let animations/lazy content settle a beat

        // Full wait for an async consent banner only on the first page; afterwards the
        // consent state lives in the context, so a short check is enough.
        if (await dismissCookieBanner(page, { waitMs: pages.length === 0 ? 3000 : 250 })) {
          onEvent({ type: "cookie_banner_dismissed", url });
          await page.waitForTimeout(300); // let the banner's exit animation finish
        }

        const screenshotPath = path.join(screenshotsDir, `${id}.png`);
        await page.screenshot({ path: screenshotPath, fullPage: true });

        const elements = await extractElements(page);
        const linkLabels = await extractLinks(page);
        const links = Array.from(linkLabels.keys()).filter((l) => isSameOrigin(l, origin));
        const title = await page.title();
        for (const c of collectors) await c.afterLoad(page, pageCtx);

        const info = known.get(url)!;
        const finalUrl = normalize(page.url());
        const record: PageRecord = {
          id,
          url,
          ...(finalUrl !== url ? { finalUrl } : {}),
          title,
          status: response?.status() ?? 0,
          screenshotPath,
          screenshotFile: `screenshots/${id}.png`,
          depth,
          urlTemplate: urlTemplate(url),
          foundVia: Array.from(info.foundVia),
          discoveredFrom: info.from,
          elements,
          links,
        };
        pages.push(record);
        onEvent({ type: "page_captured", page: record });

        for (const link of links) consider(link, depth + 1, "link", id, false, linkLabels.get(link) ?? null);
        // Sitemap URLs are queued once the seed has resolved its final origin.
        if (!seedsQueued) {
          seedsQueued = true;
          for (const s of opts.seeds ?? []) consider(s.url, 1, s.foundVia, null);
        }
      } catch (err: any) {
        skip(url, "error", err?.message ?? String(err));
        onEvent({ type: "error", url, message: err?.message ?? String(err) });
      }
    }
  } finally {
    await browser.close();
  }

  for (const q of queue) if (!visited.has(q.url)) skip(q.url, "max-pages");

  // "found via" can grow after a page was captured (e.g. a sitemap URL that is also linked).
  for (const p of pages) p.foundVia = Array.from(known.get(p.url)?.foundVia ?? p.foundVia ?? []);

  const sitemap: Sitemap = {
    runId: path.basename(runDir),
    seedUrl,
    origin,
    crawledAt: new Date().toISOString(),
    pages,
    ...(opts.discovery ? { discovery: opts.discovery } : {}),
    skipped,
    skippedCount,
  };
  fs.writeFileSync(path.join(runDir, "sitemap.json"), JSON.stringify(sitemap, null, 2));
  onEvent({ type: "done", sitemap });
  return sitemap;
}

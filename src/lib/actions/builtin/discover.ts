import { request } from "playwright";
import { authContextOptions } from "../../browserContext";
import { crawlSite } from "../../crawler";
import { countDisallowRules, isAllowedByRobots, parseRobots, RobotsRules } from "../../discovery/robots";
import { collectSitemapUrls, Fetcher } from "../../discovery/sitemap";
import { writeMapOutputs } from "../../map/outputs";
import type { DiscoveryInfo, Sitemap } from "../../types";
import type { ActionDefinition } from "../types";

export interface DiscoverOptions {
  useSitemap: boolean;
  maxPerTemplate: number;
  sitemapMaxUrls: number;
}

export interface DiscoverResult {
  origin: string;
  pages: number;
  pagesFromSitemap: number;
  skippedCount: number;
  errors: number;
  discovery: DiscoveryInfo;
}

const USER_AGENT = "Mozilla/5.0 (compatible; SiteExplorer/2.0; site testing tool)";

function sameSite(a: string, b: string): boolean {
  const host = (u: string) => new URL(u).hostname.replace(/^www\./, "");
  try {
    return host(a) === host(b);
  } catch {
    return false;
  }
}

export const discoverAction: ActionDefinition<DiscoverOptions, DiscoverResult> = {
  id: "discover",
  label: "Discover pages",
  description:
    "Reads /robots.txt and /sitemap.xml, then crawls links from the homepage in a real browser that renders JavaScript. Records each page's screenshot, status, URL template and how it was found.",
  category: "Mapping",
  kind: "foundation",
  risk: "passive",
  dependsOn: [],
  defaultOptions: { useSitemap: true, maxPerTemplate: 5, sitemapMaxUrls: 500 },
  parseOptions(raw) {
    const o = { ...this.defaultOptions, ...((raw as object) ?? {}) } as DiscoverOptions;
    if (typeof o.useSitemap !== "boolean") throw new Error("useSitemap must be true or false");
    if (!Number.isInteger(o.maxPerTemplate) || o.maxPerTemplate < 1 || o.maxPerTemplate > 100) throw new Error("maxPerTemplate must be 1–100");
    if (!Number.isInteger(o.sitemapMaxUrls) || o.sitemapMaxUrls < 0 || o.sitemapMaxUrls > 10_000) throw new Error("sitemapMaxUrls must be 0–10000");
    return o;
  },

  async run(ctx, opts) {
    const origin = new URL(ctx.url).origin;
    const { storageState } = authContextOptions(ctx.settings); // fails early when the login session is gone
    const api = await request.newContext({ userAgent: USER_AGENT, timeout: 15_000 });
    const fetcher: Fetcher = async (url) => {
      const res = await api.get(url, { failOnStatusCode: false, maxRedirects: 5 });
      return { status: res.status(), body: await res.body(), contentType: res.headers()["content-type"] ?? "" };
    };

    let robots: RobotsRules | null = null;
    const discovery: DiscoveryInfo = { robots: null, sitemaps: [], sitemapUrls: 0, sitemapTruncated: false };
    let seeds: { url: string; foundVia: "sitemap" }[] = [];

    try {
      ctx.progress(0, undefined, "Reading robots.txt");
      try {
        const res = await fetcher(`${origin}/robots.txt`);
        const found = res.status < 400 && !/text\/html/i.test(res.contentType);
        if (found) robots = parseRobots(res.body.toString("utf-8"));
        discovery.robots = {
          found,
          status: res.status,
          sitemaps: robots?.sitemaps ?? [],
          disallowRules: robots ? countDisallowRules(robots) : 0,
          respected: ctx.settings.respectRobots,
        };
      } catch (err) {
        ctx.log("warn", `robots.txt could not be read: ${err instanceof Error ? err.message : String(err)}`);
      }

      if (opts.useSitemap) {
        ctx.progress(0, undefined, "Reading sitemap.xml");
        const starts = [...(robots?.sitemaps ?? []), `${origin}/sitemap.xml`];
        const sm = await collectSitemapUrls(starts, fetcher, { maxUrls: Math.max(opts.sitemapMaxUrls, 1) });
        discovery.sitemaps = sm.files;
        discovery.sitemapTruncated = sm.truncated;
        const sameOrigin = sm.urls.filter((u) => sameSite(u, origin));
        discovery.sitemapUrls = sameOrigin.length;
        seeds = sameOrigin.slice(0, opts.sitemapMaxUrls).map((url) => ({ url, foundVia: "sitemap" as const }));
        ctx.log("info", `Sitemaps: ${sm.files.filter((f) => f.kind !== "error").length} file(s), ${sameOrigin.length} URL(s) on this site`);
      }
    } finally {
      await api.dispose();
    }

    const rules = robots;
    const isAllowed =
      ctx.settings.respectRobots && rules
        ? (url: string) => {
            const u = new URL(url);
            return isAllowedByRobots(rules, u.pathname + u.search);
          }
        : undefined;

    let captured = 0;
    let errors = 0;
    const sitemap: Sitemap = await crawlSite(
      {
        seedUrl: ctx.url,
        maxPages: ctx.settings.maxPages,
        maxDepth: ctx.settings.maxDepth,
        includePatterns: ctx.settings.includePatterns,
        excludePatterns: ctx.settings.excludePatterns,
        runDir: ctx.runDir,
        headless: ctx.settings.headless,
        delayMs: ctx.settings.delayMs,
        collectors: ctx.collectors,
        signal: ctx.signal,
        seeds,
        isAllowed,
        isDangerous: (url, label) => {
          const verdict = ctx.guard.check({ href: url, label });
          if (!verdict.dangerous) return null;
          ctx.emit({ type: "action_skipped_dangerous", actionId: ctx.actionId, label, locator: url, matched: verdict.matched ?? "denylist" });
          return verdict.matched ?? "denylist";
        },
        maxPerTemplate: opts.maxPerTemplate,
        discovery,
        storageState,
      },
      (e) => {
        if (e.type === "page_found") ctx.event("page_found", { url: e.url, depth: e.depth });
        else if (e.type === "page_captured") {
          captured++;
          const { screenshotPath: _abs, ...page } = e.page; // absolute paths stay server-side
          ctx.event("page_captured", page);
          ctx.progress(captured, ctx.settings.maxPages, page.url);
        } else if (e.type === "cookie_banner_dismissed") ctx.event("cookie_banner_dismissed", { url: e.url });
        else if (e.type === "error") {
          errors++;
          ctx.log("warn", `Could not load ${e.url}: ${e.message}`);
        }
      }
    );
    if (ctx.signal.aborted) throw new Error("Run cancelled");
    if (sitemap.pages.length === 0) {
      const reason = sitemap.skipped?.find((s) => s.reason === "error")?.detail;
      throw new Error(`The start page could not be loaded${reason ? `: ${reason.split("\n")[0]}` : ""}`);
    }

    writeMapOutputs(ctx.runDir);
    return {
      origin: sitemap.origin ?? origin,
      pages: sitemap.pages.length,
      pagesFromSitemap: sitemap.pages.filter((p) => p.foundVia?.includes("sitemap")).length,
      skippedCount: sitemap.skippedCount ?? 0,
      errors,
      discovery,
    };
  },

  summarize: (r) => ({
    metrics: [
      { label: "Pages mapped", value: r.pages },
      { label: "Found in sitemap", value: r.pagesFromSitemap },
      { label: "Not crawled (limits, robots, filters)", value: r.skippedCount, tone: r.skippedCount > 0 ? "warn" : "good" },
      { label: "robots.txt", value: r.discovery.robots?.found ? "found" : "not found" },
      { label: "Sitemap URLs", value: r.discovery.sitemapUrls },
      { label: "Load errors", value: r.errors, tone: r.errors > 0 ? "bad" : "good" },
    ],
  }),
};

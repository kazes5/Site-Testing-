import fs from "fs";
import path from "path";
import { request } from "playwright";
import { authContextOptions } from "../../browserContext";
import { checkUrl, hasHttpsDowngrade, isFragmentOnly, loadedWithoutRedirect, normalizeLink, runPool, UrlCheckResult } from "../../checks/links";
import type { ExtractData } from "../../extract/types";
import { redactUrl } from "../../safety/redact";
import type { Sitemap } from "../../types";
import type { LinkCheck, LinksData } from "../results";
import type { ActionDefinition } from "../types";

export interface LinksOptions {
  checkExternal: boolean;
  maxLinks: number; // at most this many URLs are requested (crawl results are free)
  timeoutMs: number; // per request
}

const USER_AGENT = "Mozilla/5.0 (compatible; SiteExplorer/2.0; link checker)";
const CONCURRENCY = 5;
// Remote sites that refuse automated clients; the link is probably fine for people.
const BOT_BLOCK_STATUSES = new Set([401, 403, 429, 999]);
const MAX_PAGES_IN_EVIDENCE = 10;

interface Target {
  url: string;
  external: boolean;
  foundOn: Set<string>; // page ids
}

function readSitemap(runDir: string): Sitemap {
  const file = path.join(runDir, "sitemap.json");
  if (!fs.existsSync(file)) throw new Error("sitemap.json not found: the discover action must run first");
  return JSON.parse(fs.readFileSync(file, "utf-8")) as Sitemap;
}

export const linksAction: ActionDefinition<LinksOptions, LinksData> = {
  id: "links",
  label: "Link checks",
  description:
    "Checks every link found on the mapped pages: broken internal links (4xx/5xx or unreachable), redirect chains longer than one hop and https→http downgrades, each with the pages it was found on. External links are optional (HEAD with GET fallback, one request at a time per host).",
  category: "Functional",
  kind: "site",
  risk: "passive",
  dependsOn: ["discover", "extract"],
  defaultOptions: { checkExternal: false, maxLinks: 500, timeoutMs: 10_000 },
  parseOptions(raw) {
    const o = { ...this.defaultOptions, ...((raw as object) ?? {}) } as LinksOptions;
    if (typeof o.checkExternal !== "boolean") throw new Error("checkExternal must be true or false");
    if (!Number.isInteger(o.maxLinks) || o.maxLinks < 1 || o.maxLinks > 10_000) throw new Error("maxLinks must be 1–10000");
    if (!Number.isInteger(o.timeoutMs) || o.timeoutMs < 1000 || o.timeoutMs > 60_000) throw new Error("timeoutMs must be 1000–60000");
    return o;
  },

  async run(ctx, opts) {
    const sitemap = readSitemap(ctx.runDir);
    const extract = ctx.artifact<ExtractData>("extract");
    const origins = new Set([new URL(ctx.url).origin, ...(sitemap.origin ? [new URL(sitemap.origin).origin] : [])]);
    const isInternal = (u: string) => origins.has(new URL(u).origin);

    const pagesById = new Map(sitemap.pages.map((p) => [p.id, p]));
    const crawled = new Map(sitemap.pages.map((p) => [normalizeLink(p.url) ?? p.url, p]));

    // 1. Every link target, with the pages it was found on.
    const targets = new Map<string, Target>();
    const add = (raw: string, pageId: string, pageUrl: string) => {
      if (isFragmentOnly(raw, pageUrl)) return;
      const url = normalizeLink(raw, pageUrl);
      if (!url) return;
      let t = targets.get(url);
      if (!t) {
        t = { url, external: !isInternal(url), foundOn: new Set() };
        targets.set(url, t);
      }
      t.foundOn.add(pageId);
    };
    for (const p of sitemap.pages) for (const l of p.links ?? []) add(l, p.id, p.url);
    for (const [pageId, p] of Object.entries(extract?.pages ?? {})) {
      for (const e of p.elements) if (e.kind === "link" && e.href) add(e.href, pageId, p.url);
    }

    // 2. Decide how each target is checked.
    const results = new Map<string, LinkCheck>();
    const toRequest: Target[] = [];
    for (const t of targets.values()) {
      const base: LinkCheck = {
        url: t.url,
        external: t.external,
        status: null,
        redirectChain: [],
        finalUrl: null,
        foundOn: Array.from(t.foundOn),
        ok: true,
        checkedWith: "skipped",
      };
      const page = crawled.get(t.url);
      if (page && page.status >= 400) {
        // Already loaded by the crawl with an error status: no need to ask again.
        results.set(t.url, { ...base, status: page.status, finalUrl: t.url, ok: false, checkedWith: "crawl" });
        continue;
      }
      if (t.external && !opts.checkExternal) {
        results.set(t.url, { ...base, error: "external links are not checked (option checkExternal)" });
        continue;
      }
      const verdict = ctx.guard.check({ href: t.url });
      if (verdict.dangerous) {
        // A GET to /logout can end a session; never request it outside the crawl.
        ctx.emit({ type: "action_skipped_dangerous", actionId: ctx.actionId, label: null, locator: t.url, matched: verdict.matched ?? "" });
        results.set(t.url, page ? { ...base, status: page.status, finalUrl: t.url, ok: true, checkedWith: "crawl" } : { ...base, error: `matches the dangerous-action list (${verdict.matched})` });
        continue;
      }
      if (page && loadedWithoutRedirect(page)) {
        // The crawl loaded this exact URL with a 2xx and no redirect (PageRecord.finalUrl):
        // a HEAD request would only repeat what we already know.
        results.set(t.url, { ...base, status: page.status, finalUrl: t.url, ok: true, checkedWith: "crawl" });
        continue;
      }
      toRequest.push(t);
    }

    // Internal first, so the cap drops external links before internal ones.
    toRequest.sort((a, b) => Number(a.external) - Number(b.external));
    const overCap = toRequest.splice(opts.maxLinks);
    for (const t of overCap) {
      const page = crawled.get(t.url);
      results.set(t.url, {
        url: t.url,
        external: t.external,
        status: page?.status ?? null,
        redirectChain: [],
        finalUrl: page ? t.url : null,
        foundOn: Array.from(t.foundOn),
        ok: true,
        checkedWith: page ? "crawl" : "skipped",
        ...(page ? {} : { error: `not checked: more than ${opts.maxLinks} links (option maxLinks)` }),
      });
    }

    // 3. Request the rest (HEAD, redirects followed by hand). Crawled pages only get here when
    // the crawl saw a redirect (or a non-2xx status), because then the chain itself matters.
    const total = toRequest.length;
    let done = 0;
    ctx.progress(0, total, total ? `Checking ${total} link(s)` : "No links to request");
    const cache = new Map<string, Promise<UrlCheckResult>>();
    const api = await request.newContext({ userAgent: USER_AGENT, ignoreHTTPSErrors: false, ...authContextOptions(ctx.settings) });
    try {
      await runPool(
        toRequest,
        {
          concurrency: CONCURRENCY,
          exclusiveKey: (t) => (t.external ? new URL(t.url).host : null),
          signal: ctx.signal,
        },
        async (t) => {
          let pending = cache.get(t.url);
          if (!pending) {
            pending = checkUrl(api, t.url, opts.timeoutMs);
            cache.set(t.url, pending);
          }
          const r = await pending;
          const page = crawled.get(t.url);
          const botBlocked = t.external && r.status !== null && BOT_BLOCK_STATUSES.has(r.status);
          let ok = r.status !== null && r.status < 400;
          let error = r.error;
          if (botBlocked) {
            ok = true;
            error = `the site refused an automated check (status ${r.status}); check it manually`;
          }
          const usedCrawl = !!page && r.redirectChain.length === 0 && r.status === page.status;
          results.set(t.url, {
            url: t.url,
            external: t.external,
            status: r.status,
            ...(error ? { error } : {}),
            redirectChain: r.redirectChain,
            finalUrl: r.finalUrl,
            foundOn: Array.from(t.foundOn),
            ok,
            checkedWith: usedCrawl ? "crawl" : r.method,
          });
          done++;
          ctx.progress(done, total, redactUrl(t.url));
        }
      );
    } finally {
      await api.dispose();
    }
    if (ctx.signal.aborted) throw new Error("Run cancelled");

    // 4. Findings, one per URL with every page it was found on.
    const links = Array.from(targets.keys()).map((u) => results.get(u)!);
    const pageUrl = (id: string) => redactUrl(pagesById.get(id)?.url ?? extract?.pages[id]?.url ?? id);
    const foundOnEvidence = (l: LinkCheck) => {
      const list = l.foundOn.slice(0, MAX_PAGES_IN_EVIDENCE).map(pageUrl);
      const more = l.foundOn.length - list.length;
      return `Found on: ${list.join(", ")}${more > 0 ? ` (+${more} more)` : ""}`;
    };
    const httpsPages = new Set(sitemap.pages.filter((p) => p.url.startsWith("https:")).map((p) => p.id));

    for (const l of links) {
      const where = { url: redactUrl(l.url), pageId: l.foundOn[0], occurrences: l.foundOn.length };
      if (!l.ok && l.checkedWith !== "skipped") {
        const what = l.status !== null ? `returns HTTP ${l.status}` : `could not be reached (${l.error ?? "request failed"})`;
        ctx.finding({
          ruleId: "links:broken",
          severity: l.external ? "moderate" : "serious",
          title: `Broken ${l.external ? "external" : "internal"} link: ${redactUrl(l.url)}`,
          description: `The link target ${what}. It is linked from ${l.foundOn.length} page(s).`,
          recommendation: l.external
            ? "Update the link to the page's new address or remove it; external sites move pages without notice."
            : l.status !== null && l.status >= 500
            ? "Fix the server error on the target page, or point the link somewhere that works."
            : "Restore the target page, add a redirect to its new address, or update/remove the link on every page listed.",
          ...where,
          evidence: { snippet: foundOnEvidence(l), ...(l.status !== null ? { value: l.status } : {}) },
        });
      }
      if (l.redirectChain.length > 1) {
        const hops = [...l.redirectChain, l.finalUrl ?? "?"].map(redactUrl).join(" → ");
        ctx.finding({
          ruleId: "links:redirect-chain",
          severity: "minor",
          title: `Redirect chain of ${l.redirectChain.length} hops: ${redactUrl(l.url)}`,
          description: `Following this link takes ${l.redirectChain.length} redirects (${hops}). Each hop adds latency and dilutes search ranking.`,
          recommendation: `Link directly to the final address (${redactUrl(l.finalUrl ?? "")}) and make the first URL redirect there in a single hop.`,
          ...where,
          evidence: { snippet: `${hops}\n${foundOnEvidence(l)}`, value: l.redirectChain.length },
        });
      }
      const fromHttpsPage = l.url.startsWith("http:") && l.foundOn.some((id) => httpsPages.has(id));
      if (hasHttpsDowngrade(l.url, l.redirectChain, l.finalUrl) || fromHttpsPage) {
        ctx.finding({
          ruleId: "links:https-downgrade",
          severity: "moderate",
          title: `Link downgrades from HTTPS to HTTP: ${redactUrl(l.url)}`,
          description: fromHttpsPage
            ? "An HTTPS page links to a plain-HTTP address, so visitors leave the encrypted connection."
            : "The link redirects from an HTTPS address to a plain-HTTP one, so visitors leave the encrypted connection.",
          recommendation: "Use the https:// address in the link and make sure the target never redirects back to http://.",
          ...where,
          evidence: { snippet: `${[l.url, ...l.redirectChain.slice(1), l.finalUrl ?? ""].filter(Boolean).map(redactUrl).join(" → ")}\n${foundOnEvidence(l)}` },
        });
      }
    }

    const checked = links.filter((l) => l.checkedWith !== "skipped").length;
    return {
      checkExternal: opts.checkExternal,
      checked,
      broken: links.filter((l) => !l.ok && l.checkedWith !== "skipped").length,
      redirects: links.filter((l) => l.redirectChain.length > 0).length,
      links,
    };
  },

  summarize: (d) => ({
    score: d.checked ? Math.round(((d.checked - d.broken) / d.checked) * 100) : undefined,
    metrics: [
      { label: "Links checked", value: d.checked },
      { label: "Broken", value: d.broken, tone: d.broken > 0 ? "bad" : "good" },
      { label: "Redirected", value: d.redirects, tone: d.links.some((l) => l.redirectChain.length > 1) ? "warn" : "good" },
      { label: "Not checked", value: d.links.length - d.checked, tone: d.links.length > d.checked ? "warn" : "good" },
      { label: "External links", value: d.checkExternal ? "checked" : "skipped" },
    ],
  }),
};

// auth-checks (PLAN.md §2.5, Phase 6 brief): every page and API call seen while logged in is
// requested again WITHOUT the login session (plain GETs, no redirects followed). A redirect,
// 401 or 403 means protected; a 2xx with real content means exposed, unless the URL also
// loaded on a short anonymous crawl from the start page (then it is simply public).
// Passive: only GET requests, the dangerous-action guard filters every URL (no sign-out
// links), and no response body or cookie value is ever stored.
import { request, type Request, type Response } from "playwright";
import { authContextOptions, prepareContext } from "../../browserContext";
import { readSitemap } from "../../flows/session";
import { GUARDED_CONTEXT_OPTIONS, RequestGuard } from "../../safety/requestGuard";
import { redactUrl } from "../../safety/redact";
import {
  canonicalUrl,
  errLine,
  fetchOnce,
  hasPasswordField,
  is2xx,
  isRedirect,
  looksLikeLoginUrl,
  makeScrubber,
  normalizeContent,
  originSet,
  sameOrigin,
  SECURITY_USER_AGENT,
  seenUrls,
  type SeenUrl,
} from "../../security/common";
import type { AuthCheckResult, AuthChecksData } from "../results";
import type { ActionContext, ActionDefinition } from "../types";

export interface AuthChecksOptions {
  maxUrls: number; // logged-in URLs checked (pages + API calls)
  anonymousPages: number; // pages on the anonymous crawl that decides what is public
  findApiCalls: boolean; // reload the logged-in pages in a browser to record their API calls
}

const HREF = /<a\b[^>]*?\bhref\s*=\s*["']([^"'#][^"']*)["']/gi;

/** Short anonymous crawl (no session) from the start URL: the set of URLs anyone can load. */
export async function anonymousCrawl(
  ctx: Pick<ActionContext, "url" | "guard">,
  origins: Set<string>,
  maxPages: number,
  count: () => void
): Promise<Set<string>> {
  const publicUrls = new Set<string>();
  const api = await request.newContext({ userAgent: SECURITY_USER_AGENT });
  try {
    const queue = [canonicalUrl(ctx.url)];
    const seen = new Set(queue);
    let fetched = 0;
    while (queue.length && fetched < maxPages) {
      let url = queue.shift()!;
      // follow up to 5 redirects by hand so every request is counted
      let res = null;
      for (let hop = 0; hop < 6 && fetched < maxPages; hop++) {
        res = await fetchOnce(api, url);
        fetched++;
        count();
        if (!isRedirect(res.status) || !res.location || !sameOrigin(res.location, origins)) break;
        const next = canonicalUrl(res.location);
        if (ctx.guard.check({ href: next }).dangerous) break;
        url = next;
      }
      if (!res || !is2xx(res.status)) continue;
      publicUrls.add(url);
      if (!/html/i.test(res.headers["content-type"] ?? "")) continue;
      for (const m of res.body.matchAll(HREF)) {
        let link: string;
        try {
          link = canonicalUrl(new URL(m[1].replace(/&amp;/g, "&"), url).toString());
        } catch {
          continue;
        }
        if (seen.has(link) || !sameOrigin(link, origins) || ctx.guard.check({ href: link }).dangerous) continue;
        seen.add(link);
        queue.push(link);
      }
    }
  } finally {
    await api.dispose().catch(() => undefined);
  }
  return publicUrls;
}

/** Reloads the logged-in pages in a guarded browser (read-only) and records their GET API calls. */
async function recordApiCalls(ctx: ActionContext, pages: SeenUrl[], origins: Set<string>, count: (n: number) => void): Promise<SeenUrl[]> {
  const found = new Map<string, SeenUrl>();
  const guard = new RequestGuard({ mode: "read-only", origins: Array.from(origins) });
  const browser = await ctx.launchBrowser();
  try {
    const context = await prepareContext(await browser.newContext({ ...GUARDED_CONTEXT_OPTIONS, ...authContextOptions(ctx.settings) }));
    await guard.install(context);
    let issued = 0;
    context.on("request", () => issued++);
    for (const p of pages) {
      if (ctx.signal.aborted) throw new Error("Run cancelled");
      const page = await context.newPage();
      const onResponse = (r: Response) => {
        const req: Request = r.request();
        const type = req.resourceType();
        if ((type !== "xhr" && type !== "fetch") || req.method() !== "GET") return;
        let url: string;
        try {
          url = canonicalUrl(r.url());
        } catch {
          return;
        }
        if (!sameOrigin(url, origins) || found.has(url)) return;
        found.set(url, { url, kind: "api", status: r.status(), source: "xhr" });
      };
      page.on("response", onResponse);
      try {
        await page.goto(p.url, { waitUntil: "domcontentloaded", timeout: 20_000 });
        await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => undefined);
      } catch (err) {
        ctx.log("warn", `auth-checks: could not reload ${redactUrl(p.url)}: ${errLine(err)}`);
      } finally {
        await page.close().catch(() => undefined);
      }
    }
    count(Math.max(0, issued - guard.blocked.length));
    await context.close().catch(() => undefined);
  } finally {
    await browser.close().catch(() => undefined);
  }
  return Array.from(found.values());
}

export const authChecksAction: ActionDefinition<AuthChecksOptions, AuthChecksData> = {
  id: "auth-checks",
  label: "Auth checks",
  description:
    "Requests every page and API call seen while logged in again without the login session, and reports anything that still shows its content to logged-out visitors. Needs a run with a login session; plain GET requests only.",
  category: "Security",
  kind: "site",
  risk: "passive",
  dependsOn: ["discover"],
  runsAfter: ["flows"],
  defaultOptions: { maxUrls: 100, anonymousPages: 30, findApiCalls: true },
  parseOptions(raw) {
    const o = { ...this.defaultOptions, ...((raw as object) ?? {}) } as AuthChecksOptions;
    if (!Number.isInteger(o.maxUrls) || o.maxUrls < 1 || o.maxUrls > 1000) throw new Error("maxUrls must be 1–1000");
    if (!Number.isInteger(o.anonymousPages) || o.anonymousPages < 1 || o.anonymousPages > 500) throw new Error("anonymousPages must be 1–500");
    if (typeof o.findApiCalls !== "boolean") throw new Error("findApiCalls must be true or false");
    return o;
  },

  async run(ctx, opts) {
    const profile = ctx.settings.authProfile;
    if (!profile) throw new Error('Auth checks need a run with a login session: choose one under "Log in with"');
    const { storageState } = authContextOptions(ctx.settings); // fails clearly when the session is gone
    const scrub = makeScrubber([storageState]);
    if (!readSitemap(ctx.runDir)) throw new Error("sitemap.json not found: the discover action must run first");
    const origins = originSet(ctx);
    let requestsSent = 0;
    const count = (n = 1) => {
      requestsSent += n;
    };
    const safe = (u: SeenUrl) => {
      const v = ctx.guard.check({ href: u.url });
      if (v.dangerous) ctx.emit({ type: "action_skipped_dangerous", actionId: ctx.actionId, label: null, locator: redactUrl(u.url), matched: v.matched ?? "" });
      return !v.dangerous;
    };

    // 1. What the logged-in run saw: crawled pages (2xx), flows' GET calls, and (optionally)
    //    the API calls each page makes while loading.
    const seen = seenUrls(ctx).filter((u) => (u.status === null || is2xx(u.status)) && safe(u));
    const pages = seen.filter((u) => u.kind === "page");
    ctx.progress(0, undefined, `${seen.length} logged-in URL(s) found`);
    if (opts.findApiCalls && pages.length) {
      const known = new Set(seen.map((u) => u.url));
      for (const api of await recordApiCalls(ctx, pages.slice(0, opts.maxUrls), origins, count)) {
        if (!known.has(api.url) && is2xx(api.status) && safe(api)) seen.push(api);
      }
    }
    let targets = seen;
    if (targets.length > opts.maxUrls) {
      ctx.log("warn", `${targets.length - opts.maxUrls} URL(s) not checked (option maxUrls = ${opts.maxUrls})`);
      targets = targets.slice(0, opts.maxUrls);
    }

    // 2. What anyone can load: a short crawl without the session.
    const publicUrls = await anonymousCrawl(ctx, origins, opts.anonymousPages, () => count());

    // 3. Every logged-in URL again, logged out.
    const results: AuthCheckResult[] = [];
    const api = await request.newContext({ userAgent: SECURITY_USER_AGENT });
    try {
      let done = 0;
      for (const t of targets) {
        if (ctx.signal.aborted) throw new Error("Run cancelled");
        const res = await fetchOnce(api, t.url);
        count();
        const base = { url: redactUrl(t.url), kind: t.kind, loggedInStatus: t.status, loggedOutStatus: res.status, loggedOutRedirect: null as string | null };
        let r: AuthCheckResult;
        if (res.error) r = { ...base, verdict: "error", note: scrub(res.error) };
        else if (res.status === 401 || res.status === 403) r = { ...base, verdict: "protected" };
        else if (isRedirect(res.status)) {
          const to = res.location ? redactUrl(res.location) : null;
          r = { ...base, loggedOutRedirect: to, verdict: "protected", ...(to && !looksLikeLoginUrl(to) ? { note: "redirected, but not to a page that looks like a login" } : {}) };
        } else if (is2xx(res.status)) {
          if (publicUrls.has(t.url)) r = { ...base, verdict: "public", note: "also loads on the anonymous crawl" };
          else if (hasPasswordField(res.body)) r = { ...base, verdict: "protected", note: "a login form is shown instead of the content" };
          else if (!normalizeContent(res.body)) r = { ...base, verdict: "protected", note: "empty response when logged out" };
          else r = { ...base, verdict: "exposed" };
        } else if (res.status !== null && res.status >= 500) r = { ...base, verdict: "error", note: `server error ${res.status} when logged out` };
        else r = { ...base, verdict: "protected", note: `${res.status} when logged out` };
        results.push(r);
        ctx.progress(++done, targets.length, r.url);
      }
    } finally {
      await api.dispose().catch(() => undefined);
    }

    for (const r of results.filter((x) => x.verdict === "exposed")) {
      const path = new URL(r.url).pathname;
      ctx.finding({
        ruleId: "auth-checks:exposed-when-logged-out",
        severity: "serious",
        title: `${r.kind === "api" ? "API call" : "Page"} ${path} loads without logging in`,
        description: `${r.url} returned ${r.loggedInStatus ?? "content"} with the login session and ${r.loggedOutStatus} with real content without it, and it is not reachable from the public pages.`,
        recommendation:
          "Add the same login check this page's neighbours use on the server (redirect to the login page, or answer 401/403 for API calls) before returning any content.",
        url: r.url,
        evidence: { snippet: `logged in: ${r.loggedInStatus ?? "?"} · logged out: ${r.loggedOutStatus}` },
      });
    }
    const exposed = results.filter((r) => r.verdict === "exposed").length;
    ctx.log("info", `auth-checks: ${results.length} URL(s) checked logged out, ${exposed} exposed, ${requestsSent} request(s) sent`);
    return { profile, checked: results.length, exposed, results, requestsSent };
  },

  summarize: (d) => ({
    metrics: [
      { label: "URLs checked", value: d.checked },
      { label: "Exposed when logged out", value: d.exposed, tone: d.exposed ? "bad" : "good" },
      { label: "Protected", value: d.results.filter((r) => r.verdict === "protected").length },
      { label: "Public", value: d.results.filter((r) => r.verdict === "public").length },
    ],
  }),
};

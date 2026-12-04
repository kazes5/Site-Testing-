// idor (PLAN.md §2.5 part b, Phase 6 brief): object URLs seen as user A (numeric / uuid ids in
// the path or query, from the crawl, flows and the API calls auth-checks recorded) are
// replayed with user B's login session (option `secondProfile`). B getting A's content means
// leaked; 401/403/404 or a redirect means isolated. GET only, redirects never followed.
// Intrusive: runs only with the per-run opt-in and the typed hostname (checked again here).
import { request } from "playwright";
import { authContextOptions } from "../../browserContext";
import { isValidProfileName } from "../../auth/store";
import { readSitemap } from "../../flows/session";
import { REDACTED, redactUrl } from "../../safety/redact";
import {
  assertIntrusiveAllowed,
  canonicalUrl,
  contentSimilarity,
  fetchOnce,
  is2xx,
  isObjectUrl,
  isRedirect,
  makeScrubber,
  originSet,
  sameOrigin,
  SECURITY_USER_AGENT,
  seenUrls,
} from "../../security/common";
import type { AuthChecksData, IdorData, IdorResult } from "../results";
import type { ActionDefinition } from "../types";

export interface IdorOptions {
  secondProfile: string | null; // login session of user B
  maxUrls: number;
  similarity: number; // 0.5–1: word overlap above which B's page counts as A's content
}

export const idorAction: ActionDefinition<IdorOptions, IdorData> = {
  id: "idor",
  label: "Cross-user access (IDOR)",
  description:
    "Replays the object URLs user A opened (orders, invoices, profiles: anything with an id in the address) with a second login session (user B), and reports pages where B sees A's data. GET requests only; needs two login sessions and the intrusive-tests opt-in.",
  category: "Security",
  kind: "site",
  risk: "intrusive",
  dependsOn: ["discover"],
  runsAfter: ["flows", "auth-checks"],
  defaultOptions: { secondProfile: null, maxUrls: 50, similarity: 0.9 },
  parseOptions(raw) {
    const o = { ...this.defaultOptions, ...((raw as object) ?? {}) } as IdorOptions;
    if (o.secondProfile !== null && !isValidProfileName(o.secondProfile)) throw new Error("secondProfile must be the name of a saved login session");
    if (!Number.isInteger(o.maxUrls) || o.maxUrls < 1 || o.maxUrls > 500) throw new Error("maxUrls must be 1–500");
    if (typeof o.similarity !== "number" || o.similarity < 0.5 || o.similarity > 1) throw new Error("similarity must be 0.5–1");
    return o;
  },

  async run(ctx, opts) {
    assertIntrusiveAllowed(ctx);
    const profileA = ctx.settings.authProfile;
    if (!profileA) throw new Error('IDOR checks need a run with a login session (user A): choose one under "Log in with"');
    if (!opts.secondProfile) throw new Error("IDOR checks need a second login session (user B): set the option secondProfile");
    if (opts.secondProfile === profileA) throw new Error("The second login session must belong to a different user than the run's login session");
    const stateA = authContextOptions(ctx.settings).storageState;
    const stateB = authContextOptions({ authProfile: opts.secondProfile }).storageState;
    const scrub = makeScrubber([stateA, stateB]);
    if (!readSitemap(ctx.runDir)) throw new Error("sitemap.json not found: the discover action must run first");
    const origins = originSet(ctx);

    // Object URLs user A saw: crawl, flows network calls, and API calls recorded by auth-checks.
    const candidates = new Map<string, number | null>();
    for (const u of seenUrls(ctx)) if (u.status === null || is2xx(u.status)) candidates.set(u.url, u.status);
    for (const r of ctx.artifact<AuthChecksData>("auth-checks")?.results ?? []) {
      if (r.url.includes(REDACTED) || !is2xx(r.loggedInStatus)) continue;
      try {
        const url = canonicalUrl(r.url);
        if (!candidates.has(url)) candidates.set(url, r.loggedInStatus);
      } catch {
        /* skip */
      }
    }
    let targets = Array.from(candidates.keys()).filter((url) => sameOrigin(url, origins) && isObjectUrl(url));
    targets = targets.filter((url) => {
      const v = ctx.guard.check({ href: url });
      if (v.dangerous) ctx.emit({ type: "action_skipped_dangerous", actionId: ctx.actionId, label: null, locator: redactUrl(url), matched: v.matched ?? "" });
      return !v.dangerous;
    });
    if (targets.length > opts.maxUrls) {
      ctx.log("warn", `${targets.length - opts.maxUrls} object URL(s) not replayed (option maxUrls = ${opts.maxUrls})`);
      targets = targets.slice(0, opts.maxUrls);
    }
    ctx.progress(0, targets.length, `${targets.length} object URL(s) to replay as user B`);

    let requestsSent = 0;
    const results: IdorResult[] = [];
    const apiA = await request.newContext({ userAgent: SECURITY_USER_AGENT, storageState: stateA });
    const apiB = await request.newContext({ userAgent: SECURITY_USER_AGENT, storageState: stateB });
    const anon = await request.newContext({ userAgent: SECURITY_USER_AGENT });
    try {
      let done = 0;
      for (const url of targets) {
        if (ctx.signal.aborted) throw new Error("Run cancelled");
        const a = await fetchOnce(apiA, url);
        requestsSent++;
        const base = { url: redactUrl(url), ownerStatus: a.status, otherStatus: null as number | null, sameContent: false };
        let r: IdorResult;
        if (!is2xx(a.status)) {
          r = { ...base, verdict: "inconclusive", note: a.error ? scrub(a.error) : `user A no longer gets this page (${a.status})` };
        } else {
          const b = await fetchOnce(apiB, url);
          requestsSent++;
          base.otherStatus = b.status;
          if (b.error) r = { ...base, verdict: "inconclusive", note: scrub(b.error) };
          else if (b.status === 401 || b.status === 403 || b.status === 404 || isRedirect(b.status)) r = { ...base, verdict: "isolated" };
          else if (!is2xx(b.status)) r = { ...base, verdict: "inconclusive", note: `user B got status ${b.status}` };
          else {
            const sim = contentSimilarity(a.body, b.body);
            if (sim < opts.similarity) {
              r = { ...base, verdict: "inconclusive", note: `user B got a different page (${Math.round(sim * 100)}% similar): check by hand` };
            } else {
              // Same content for both users: unless anyone can load it, it is A's object leaking to B.
              const n = await fetchOnce(anon, url);
              requestsSent++;
              if (is2xx(n.status) && contentSimilarity(a.body, n.body) >= opts.similarity) {
                r = { ...base, sameContent: true, verdict: "inconclusive", note: "public: the page loads the same without logging in" };
              } else {
                r = { ...base, sameContent: true, verdict: "leaked", note: `user B received user A's content (${Math.round(sim * 100)}% similar)` };
              }
            }
          }
        }
        results.push(r);
        ctx.progress(++done, targets.length, r.url);
      }
    } finally {
      await Promise.all([apiA.dispose(), apiB.dispose(), anon.dispose()].map((p) => p.catch(() => undefined)));
    }

    for (const r of results.filter((x) => x.verdict === "leaked")) {
      ctx.finding({
        ruleId: "idor:cross-user-access",
        severity: "critical",
        title: `Another user can open ${new URL(r.url).pathname}`,
        description: `${r.url} belongs to user A (session "${profileA}"). With user B's session (session "${opts.secondProfile}") it answered ${r.otherStatus} with the same content. ${r.note ?? ""}`.trim(),
        recommendation:
          "Check on the server that the logged-in user owns (or may see) the requested object before returning it, and answer 403 or 404 otherwise. Prefer looking objects up through the current user rather than by id alone.",
        url: r.url,
        evidence: { snippet: `user A: ${r.ownerStatus} · user B: ${r.otherStatus} (same content)` },
      });
    }
    const leaked = results.filter((r) => r.verdict === "leaked").length;
    ctx.log("info", `idor: ${results.length} object URL(s) replayed, ${leaked} leaked, ${requestsSent} request(s) sent (GET only)`);
    return { profileA, profileB: opts.secondProfile, checked: results.length, leaked, results, requestsSent };
  },

  summarize: (d) => ({
    metrics: [
      { label: "Object URLs replayed", value: d.checked },
      { label: "Leaked to user B", value: d.leaked, tone: d.leaked ? "bad" : "good" },
      { label: "Isolated", value: d.results.filter((r) => r.verdict === "isolated").length },
      { label: "Requests sent", value: d.requestsSent ?? 0 },
    ],
  }),
};

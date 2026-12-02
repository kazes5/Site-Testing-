// buildReport on hand-made run folders: edge cases (failed / skipped / cancelled actions, no
// findings, branding, production notice, secrets) and the realistic sample results.
import { describe, expect, it } from "vitest";
import type { Finding } from "@/lib/actions/types";
import { SEVERITIES } from "@/lib/actions/types";
import { buildReport } from "@/lib/report/build";
import { rankTopIssues } from "@/lib/report/model/issues";
import { sanitizeBranding } from "@/lib/report/model/load";
import { RULES } from "@/lib/report/rules";
import { sampleResults, sampleRun } from "../fixtures/results";
import { action, finding, makeRunDir, ORIGIN, page, result, runState, sitemapOf } from "./reportBuildHelpers";

const build = (dir: string) => buildReport(dir, { narrativeProvider: null });

const pages = [page("home", "/"), page("contact", "/contact"), page("about", "/about")];
const smokeData = (failing: string[] = []) => ({
  pages: pages.map((p) => ({ pageId: p.id, url: p.url, status: 200, consoleErrors: [], pageErrors: [], failedRequests: [], mixedContent: [], passed: !failing.includes(p.id) })),
  tests: [],
  records: pages.map((p) => ({
    id: `t-${p.id}`,
    actionId: "smoke",
    title: `Page loads cleanly: ${p.url}`,
    pageId: p.id,
    status: failing.includes(p.id) ? "failed" : "passed",
    durationMs: 0,
    steps: [],
    ...(failing.includes(p.id) ? { screenshot: `screenshots/${p.id}.png` } : {}),
  })),
});

describe("buildReport: hand-made run folders", () => {
  it("throws without run.json, and builds from run.json alone", async () => {
    await expect(build("/nonexistent/run-x")).rejects.toThrow(/run\.json/);
    const dir = makeRunDir({ state: runState([action("discover", { status: "failed", error: "The start page could not be loaded: net::ERR_NAME_NOT_RESOLVED" })], { status: "completed_with_errors" }) });
    const m = await build(dir);
    expect(m.pages).toEqual([]);
    expect(m.siteMap).toMatchObject({ pages: 0, rows: [], graphImage: null, robotsFound: false });
    expect(m.sections).toHaveLength(1);
    expect(m.sections[0]).toMatchObject({ actionId: "discover", status: "failed", metrics: [], findings: [], visuals: [] });
    expect(m.sections[0].error).toMatch(/could not be loaded/);
    expect(m.summary.tests).toEqual({ passed: 0, failed: 0, skipped: 0 });
    expect(m.summary.narrative.text).toMatch(/no pages could be mapped/);
    expect(m.summary.scores.every((s) => s.score === null)).toBe(true);
  });

  it("handles failed and skipped actions: sections without results, scores from what ran", async () => {
    const smokeFinding = finding("smoke", { ruleId: "smoke:http-error", severity: "serious", title: "HTTP 500 on /contact", description: "d", recommendation: "Fix it.", url: `${ORIGIN}/contact`, pageId: "contact", evidence: { value: 500 } });
    const dir = makeRunDir({
      state: runState(
        [
          action("discover"),
          action("extract"),
          action("smoke"),
          action("links", { status: "failed", error: "connect ECONNREFUSED" }),
          action("form-validation", { status: "skipped", skipReason: 'dependency "extract" failed' }),
        ],
        { status: "completed_with_errors" }
      ),
      sitemap: sitemapOf(pages),
      results: {
        discover: result("discover", [], {}, { metrics: [{ label: "Pages mapped", value: 3 }] }),
        extract: result("extract", [], { pages: {}, totals: {} }),
        smoke: result("smoke", [smokeFinding], smokeData(["contact"]), { tests: { passed: 2, failed: 1, skipped: 0 } }),
      },
    });
    const m = await build(dir);
    expect(m.sections.map((s) => [s.actionId, s.status])).toEqual([
      ["discover", "succeeded"],
      ["extract", "succeeded"],
      ["smoke", "succeeded"],
      ["links", "failed"],
      ["form-validation", "skipped"],
    ]);
    expect(m.sections[3]).toMatchObject({ error: "connect ECONNREFUSED", findings: [], metrics: [] });
    expect(m.sections[4].skipReason).toMatch(/dependency/);
    expect(m.summary.tests).toEqual({ passed: 2, failed: 1, skipped: 0 });
    expect(m.summary.findingCounts.serious).toBe(1);
    const functional = m.summary.scores.find((s) => s.category === "Functional")!;
    expect(functional.score).toBe(Math.round((90 + 67) / 2)); // 100 − 10, 2 of 3 tests
    expect(m.summary.narrative.text).toMatch(/Links and Form-validation could not be completed/);
    const smoke = m.sections[2];
    expect(smoke.visuals.find((v) => v.kind === "screenshot")).toMatchObject({ file: "screenshots/contact.png" });
    expect(smoke.visuals.find((v) => v.title === "Pages with problems")!.table!.rows).toEqual([["/contact", 200, 0, 0, 0]]);
    expect(m.pages.find((p) => p.pageId === "contact")!.findings).toEqual([
      { ruleId: "smoke:http-error", actionId: "smoke", severity: "serious", title: "HTTP 500 on /contact", plainTitle: RULES["smoke:http-error"].plainTitle },
    ]);
    expect(m.siteMap.rows.find((r) => r.pageId === "contact")!.findings).toBe(1);
  });

  it("a run with no findings has no top issues and full scores", async () => {
    const dir = makeRunDir({
      state: runState([action("discover"), action("smoke"), action("headers")]),
      sitemap: sitemapOf(pages),
      results: {
        discover: result("discover", [], {}),
        smoke: result("smoke", [], smokeData(), { tests: { passed: 3, failed: 0, skipped: 0 } }),
        headers: result("headers", [], { pages: [] }),
      },
    });
    const m = await build(dir);
    expect(m.summary.topIssues).toEqual([]);
    expect(Object.values(m.summary.findingCounts).every((n) => n === 0)).toBe(true);
    expect(m.summary.scores.find((s) => s.category === "Functional")!.score).toBe(100);
    expect(m.summary.scores.find((s) => s.category === "Security")).toMatchObject({ score: 100, basis: expect.stringMatching(/no issues found/) });
    expect(m.summary.narrative.text).toMatch(/found no issues/);
    expect(m.sections.every((s) => s.findings.length === 0)).toBe(true);
    expect(m.pages.every((p) => p.findings.length === 0)).toBe(true);
  });

  it("a cancelled run reports only what completed and says so", async () => {
    const dir = makeRunDir({
      state: runState([action("discover"), action("smoke"), action("links", { status: "cancelled", finishedAt: undefined })], { status: "cancelled" }),
      sitemap: sitemapOf(pages),
      results: { discover: result("discover", [], {}), smoke: result("smoke", [], smokeData(), { tests: { passed: 3, failed: 0, skipped: 0 } }) },
    });
    const m = await build(dir);
    expect(m.run.status).toBe("cancelled");
    expect(m.sections.map((s) => s.actionId)).toEqual(["discover", "smoke", "links"]);
    expect(m.sections[2]).toMatchObject({ status: "cancelled", findings: [] });
    expect(m.summary.narrative.text).toMatch(/cancelled before every check had finished/);
    expect(m.actions.find((a) => a.id === "links")!.status).toBe("cancelled");
  });

  it("orders sections by catalog, not run order, and keeps unknown actions last", async () => {
    const dir = makeRunDir({
      state: runState([action("discover"), action("headers"), action("smoke"), action("future-check"), action("extract")]),
      sitemap: sitemapOf(pages),
    });
    const m = await build(dir);
    expect(m.sections.map((s) => s.actionId)).toEqual(["discover", "extract", "smoke", "headers", "future-check"]);
    expect(m.sections[4]).toMatchObject({ category: "Other", method: "" });
    expect(m.methodology.checks.map((c) => c.actionId)).toEqual(m.sections.map((s) => s.actionId));
    expect(m.actions.map((a) => a.id)).toEqual(m.sections.map((s) => s.actionId));
  });

  it("copies branding (sanitized) and drops an SVG or oversized logo", async () => {
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    const dir = makeRunDir({
      state: runState([action("discover")]),
      branding: { clientName: "  Acme Ltd  ", preparedBy: "QA team", intro: "x".repeat(1500), logoDataUrl: png, extra: "<script>" },
    });
    const m = await build(dir);
    expect(m.branding).toEqual({ clientName: "Acme Ltd", preparedBy: "QA team", intro: "x".repeat(1000), logoDataUrl: png });
    expect(sanitizeBranding({ clientName: "A", logoDataUrl: "data:image/svg+xml;base64,PHN2Zz4=" })).toEqual({ clientName: "A" });
    expect(sanitizeBranding({ logoDataUrl: `data:image/png;base64,${"A".repeat(300_000)}` })).toBeNull();
    expect(sanitizeBranding({ clientName: "x".repeat(300) })!.clientName).toHaveLength(200);
    expect(sanitizeBranding("nope")).toBeNull();
    const none = await build(makeRunDir({ state: runState([action("discover")]), branding: "{not json" }));
    expect(none.branding).toBeNull();
  });

  it("sets the production notice only when submissions or intrusive tests ran on production", async () => {
    const full = runState([action("discover"), action("extract"), action("form-validation")], {
      safety: {
        host: "shop.example.com",
        hostLabel: "production",
        interactiveMode: "full",
        intrusiveAllowed: false,
        optIns: { formSubmissions: true, intrusive: false },
        confirmedHost: "shop.example.com",
        attestedAt: "2026-12-01T10:00:00.000Z",
      },
    });
    const m = await build(makeRunDir({ state: full }));
    expect(m.safety.productionNotice).toMatch(/^Form submissions were allowed against production at the user's request on 1 December 2026\./);
    expect(m.safety.productionNotice).toMatch(/shop\.example\.com \(hostname typed to confirm\)/);
    expect(m.safety.productionNotice).toMatch(/Allow form submissions on this site/);
    expect(m.safety.productionNotice).toMatch(/Form-validation/);
    expect(m.methodology.checks.find((c) => c.actionId === "form-validation")!.text).toMatch(/full interactive mode/);

    const staging = await build(makeRunDir({ state: { ...full, safety: { ...full.safety, hostLabel: "staging" } } }));
    expect(staging.safety.productionNotice).toBeNull();
    const notRun = await build(
      makeRunDir({ state: { ...full, actions: full.actions.map((a) => (a.id === "form-validation" ? { ...a, status: "skipped" as const, startedAt: undefined } : a)) } })
    );
    expect(notRun.safety.productionNotice).toBeNull();
    const readOnly = await build(makeRunDir({ state: runState([action("discover"), action("extract"), action("form-validation")]) }));
    expect(readOnly.safety.productionNotice).toBeNull();
    expect(readOnly.methodology.checks.find((c) => c.actionId === "form-validation")!.text).toMatch(/read-only/);

    const intrusive = await build(
      makeRunDir({
        state: runState([action("discover"), action("injection", { risk: "intrusive" })], {
          safety: { ...full.safety, interactiveMode: "read-only", intrusiveAllowed: true, optIns: { formSubmissions: false, intrusive: true } },
        }),
      })
    );
    expect(intrusive.safety.productionNotice).toMatch(/^Intrusive tests were run against production at the user's request on 1 December 2026\./);
    expect(intrusive.methodology.limits.some((l) => /harmless marker payloads/.test(l))).toBe(true);
  });

  it("never copies secrets from run.json, findings or events", async () => {
    const leaky: Finding = finding("smoke", {
      ruleId: "smoke:console-error",
      severity: "moderate",
      title: "Console error: request to https://api.example.com/v1?token=tok-SECRET failed",
      description: "d",
      recommendation: "r",
      url: `${ORIGIN}/account?session_id=sess-SECRET&page=2`,
      pageId: "home",
      evidence: {
        snippet: "Cookie: sid=abc123; theme=dark\nfetch https://u:pw-SECRET@api.example.com/x\npassword=hunter2-SECRET",
        request: { method: "POST", url: `${ORIGIN}/login?api_key=key-SECRET`, headers: { authorization: "Bearer bearer-SECRET", cookie: "sid=abc123" }, body: { password: "pw2-SECRET", email: "a@example.com" } },
      },
    });
    const dir = makeRunDir({
      state: runState([action("discover", { options: { apiKey: "opt-SECRET" } }), action("smoke", { error: "failed with Authorization: Basic auth-SECRET" })], {
        url: "https://user:login-SECRET@shop.example.com/?token=url-SECRET",
      }),
      sitemap: sitemapOf([page("home", "/?token=page-SECRET")]),
      results: { smoke: result("smoke", [leaky], smokeData()) },
      events: [{ type: "action_skipped_dangerous", actionId: "discover", label: "Log out", locator: `${ORIGIN}/logout?csrf=csrf-SECRET`, matched: "log out" }],
    });
    const m = await build(dir);
    const json = JSON.stringify(m);
    expect(json).not.toMatch(/SECRET|abc123|hunter2/);
    expect(json).toContain("[REDACTED]");
    expect(m.siteMap.dangerousSkipped[0].url).toContain("logout");
    const affected = m.sections.find((s) => s.actionId === "smoke")!.findings[0].affected[0];
    expect(affected.evidence!.request).toMatch(/POST/);
    expect(affected.evidence!.snippet).toMatch(/theme|Cookie/);
  });

  it("dedupes dangerous skips reported by the crawl and by the link checker", async () => {
    const dir = makeRunDir({
      state: runState([action("discover"), action("links")]),
      sitemap: sitemapOf(pages, { skipped: [{ url: `${ORIGIN}/logout`, reason: "dangerous", detail: "log out" }], skippedCount: 1 }),
      events: [
        { type: "action_skipped_dangerous", actionId: "discover", label: "Log out", locator: `${ORIGIN}/logout`, matched: "log out" },
        { type: "action_skipped_dangerous", actionId: "links", label: null, locator: `${ORIGIN}/logout`, matched: "log out" },
      ],
    });
    const m = await build(dir);
    expect(m.siteMap.dangerousSkipped).toEqual([{ url: `${ORIGIN}/logout`, label: "Log out", matched: "log out" }]);
    expect(m.siteMap.notCrawled).toEqual({ dangerous: 1 });
  });

  it("reports the graph image when it was rendered", async () => {
    const m = await build(makeRunDir({ state: runState([action("discover")]), sitemap: sitemapOf(pages), files: { "report/site-map.png": "png" } }));
    expect(m.siteMap.graphImage).toBe("report/site-map.png");
  });
});

describe("top issues", () => {
  const f = (ruleId: string, severity: Finding["severity"], pageId: string, occurrences?: number) =>
    finding(ruleId.split(":")[0], { ruleId, severity, title: ruleId, description: "", recommendation: "", pageId, ...(occurrences ? { occurrences } : {}) });
  const pagesOf = (x: Finding) => ({ pageIds: x.pageId ? [x.pageId] : [], count: Math.max(1, x.occurrences ?? 1) });

  it("ranks by severity, then pages affected; merges a rule across findings, skips info, keeps 10", () => {
    const findings = [
      f("smoke:http-error", "serious", "a"), // 3 × 1
      f("headers:missing-nosniff", "minor", "a", 8), // 1 × 8
      f("links:broken", "serious", "a"),
      f("links:broken", "serious", "b"), // 3 × 2 (pages a, b)
      f("links:broken", "serious", "b"),
      f("smoke:info-thing", "info", "a", 50),
      ...Array.from({ length: 12 }, (_, i) => f(`x:rule-${i}`, "minor", `p${i}`)),
    ];
    const top = rankTopIssues(findings, pagesOf);
    expect(top).toHaveLength(10);
    // serious issues first (more pages first), then minor ones; a minor issue on 8 pages
    // never outranks a serious one
    expect(top.slice(0, 3).map((i) => [i.ruleId, i.pages])).toEqual([
      ["links:broken", 2],
      ["smoke:http-error", 1],
      ["headers:missing-nosniff", 8],
    ]);
    expect(top[0].occurrences).toBe(3);
    expect(top.some((i) => i.severity === "info")).toBe(false);
    expect(top.map((i) => i.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(top[0].plainTitle).toBe(RULES["links:broken"].plainTitle);
    expect(top[3].plainTitle).toBe("Rule 0"); // unknown rule: readable fallback
  });
});

describe("buildReport: the sample results (every Phase 2 action)", () => {
  it("matches the sums over the sample results", async () => {
    const dir = makeRunDir({ state: sampleRun, results: sampleResults });
    const m = await build(dir);
    const all = Object.values(sampleResults);
    for (const s of SEVERITIES) expect(m.summary.findingCounts[s]).toBe(all.reduce((a, r) => a + r.summary.findingCounts[s], 0));
    // run-suite re-runs the exported copies of the other tests, so it is not counted again
    const counted = Object.entries(sampleResults).filter(([id]) => id !== "run-suite").map(([, r]) => r);
    expect(m.summary.tests.passed).toBe(counted.reduce((a, r) => a + (r.summary.tests?.passed ?? 0), 0));
    expect(m.summary.tests.failed).toBe(counted.reduce((a, r) => a + (r.summary.tests?.failed ?? 0), 0));
    expect(m.sections.map((s) => s.actionId)).toEqual(["discover", "extract", "smoke", "links", "form-validation", "headers", "ai-plan", "review", "export-suite", "run-suite"]);
    expect(m.summary.topIssues.length).toBeLessThanOrEqual(10);
    // (The sample data uses invented rule ids such as smoke:http-5xx; they get readable fallback titles.)
    for (const i of m.summary.topIssues) expect(i.plainTitle.length).toBeGreaterThan(0);
    for (const s of m.sections) {
      const r = sampleResults[s.actionId];
      if (r) expect(s.findings.reduce((a, g) => a + g.affected.length, 0)).toBe(r.findings.length);
    }
  });
});

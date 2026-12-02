// Acceptance (Phase 3): the report M(). A Starter-tests run on the fixture /qa/ section, run
// through the app's own RunManager (getRunManager(): builds the report when the run finishes),
// must produce report/report.json + a report_ready event, and every number in the model must
// match the actions' result.json files (the ground truth).
import fs from "fs";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TestActionData } from "@/lib/actions/results";
import { SEVERITIES, type Finding, type Severity } from "@/lib/actions/types";
import { createRegistry } from "@/lib/runs";
import type { ReportModel } from "@/lib/report/types";
import { pathOf, QaEnv, QaRun, runQa, startQaEnv, STARTER_PRESET, withoutAiKeys } from "./helpers";
import { SEVERITY_RANK } from "./reportHelpers";

let env: QaEnv;
let run: QaRun;
let loaded: ReportModel | null = null;
let restoreKeys: () => void;
const TEST_ACTIONS = ["smoke", "links", "form-validation", "headers"];

/** Every finding of every action in the run (from actions/<id>/result.json). */
function allFindings(): Finding[] {
  return run.state.actions.filter((a) => run.hasResult(a.id)).flatMap((a) => run.result(a.id).findings);
}

function readModel(): ReportModel | null {
  const file = path.join(run.runDir, "report", "report.json");
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf-8")) : null;
}

/** The model; fails the test (not the whole file) with the report_ready error when it is missing. */
function M(): ReportModel {
  if (loaded) return loaded;
  const ready = run.events.filter((e) => e.type === "report_ready").pop() as { error?: string } | undefined;
  throw new Error(`report/report.json was not written (report_ready ${ready ? `error: ${ready.error}` : "event missing"})`);
}

beforeAll(async () => {
  restoreKeys = withoutAiKeys(); // template narrative; never call the network in tests
  env = await startQaEnv({ appManager: true });
  run = await runQa(env, STARTER_PRESET);
  loaded = readModel();
});
afterAll(async () => {
  restoreKeys?.();
  await env?.close();
});

describe("report built after a Starter-tests run", () => {
  it("the run completed and a report_ready event (without error) follows the final run status", () => {
    expect(run.state.status).toBe("completed");
    const ready = run.events.filter((e) => e.type === "report_ready");
    expect(ready, "exactly one report_ready event").toHaveLength(1);
    const ev = ready[0] as Extract<(typeof run.events)[number], { type: "report_ready" }>;
    expect(ev.error, `report build error: ${ev.error}`).toBeUndefined();
    const finalStatus = run.events.filter((e) => e.type === "run_status").pop()!;
    expect(ev.seq).toBeGreaterThan(finalStatus.seq);
    expect(ev.generatedAt).toBe(M().generatedAt);
  });

  it("readReport() returns report.json", async () => {
    const { readReport } = await import("@/lib/report");
    expect(readReport(run.runDir)).toEqual(M());
  });

  it("model header: version, tool version, run and safety", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "package.json"), "utf-8"));
    expect(M().version).toBe(1);
    expect(M().toolVersion).toBe(pkg.version);
    expect(Number.isNaN(Date.parse(M().generatedAt))).toBe(false);
    expect(M().run).toMatchObject({ runId: run.runId, url: env.seed, host: env.host, hostLabel: "production", status: "completed", headless: true });
    expect(new URL(M().run.finalOrigin).origin).toBe(new URL(env.site.url).origin);
    expect(M().run.durationMs ?? 0).toBeGreaterThan(0);
    expect(M().run.settings).toMatchObject({ maxPages: 30, maxDepth: 2 });
    expect(M().safety).toMatchObject({
      attestedAt: run.state.safety.attestedAt,
      interactiveMode: "read-only",
      intrusiveAllowed: false,
      optIns: { formSubmissions: false, intrusive: false },
      confirmedHost: null,
      productionNotice: null, // read-only on production: nothing intrusive or submitting ran
    });
    expect(M().branding).toBeNull();
  });

  it("actions: one entry per action of the run, with the run's statuses", () => {
    expect(M().actions.map((a) => a.id).sort()).toEqual(run.state.actions.map((a) => a.id).sort());
    for (const a of run.state.actions) {
      const m = M().actions.find((x) => x.id === a.id)!;
      expect(m, a.id).toMatchObject({ label: a.label, status: a.status, autoIncluded: a.autoIncluded });
      expect(m.category.length, a.id).toBeGreaterThan(0);
    }
  });
});

describe("summary matches the action results", () => {
  it("findingCounts per severity == sum over every action's result.json", () => {
    const expected = Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<Severity, number>;
    for (const a of run.state.actions) {
      if (!run.hasResult(a.id)) continue;
      const r = run.result(a.id);
      for (const s of SEVERITIES) expected[s] += r.summary.findingCounts[s] ?? 0;
    }
    expect(M().summary.findingCounts).toEqual(expected);
    // and the summaries agree with the findings themselves
    const byFinding = Object.fromEntries(SEVERITIES.map((s) => [s, allFindings().filter((f) => f.severity === s).length]));
    expect(M().summary.findingCounts).toEqual(byFinding);
    expect(Object.values(expected).reduce((a, b) => a + b, 0)).toBeGreaterThan(10);
  });

  it("test totals == sum of the actions' summary.tests except run-suite (and of their records)", () => {
    // run-suite re-runs the exported tests: counting it would count them twice (lead decision)
    const sum = { passed: 0, failed: 0, skipped: 0 };
    const recs = { passed: 0, failed: 0, skipped: 0 };
    for (const a of run.state.actions) {
      if (!run.hasResult(a.id) || a.id === "run-suite") continue;
      const r = run.result<Partial<TestActionData>>(a.id);
      if (r.summary.tests) for (const k of ["passed", "failed", "skipped"] as const) sum[k] += r.summary.tests[k];
      for (const rec of r.data?.records ?? []) recs[rec.status]++;
    }
    expect(M().summary.tests).toEqual(sum);
    expect(M().summary.tests).toEqual(recs);
    expect(sum.passed).toBeGreaterThan(0);
    expect(sum.failed).toBeGreaterThan(0); // smoke: console / 404 / 500 pages fail
  });

  it("top issues: at most 10, no info, ranked by severity, then pages affected, then occurrences", () => {
    const top = M().summary.topIssues;
    expect(top.length).toBeGreaterThan(0);
    expect(top.length).toBeLessThanOrEqual(10);
    expect(top.map((t) => t.rank)).toEqual(top.map((_, i) => i + 1));
    expect(top.filter((t) => t.severity === "info").map((t) => t.ruleId), "info findings are not top issues").toEqual([]);
    const listing = top.map((t) => `${t.rank}. ${t.ruleId} ${t.severity} pages=${t.pages} occ=${t.occurrences}`).join("\n");
    for (let i = 1; i < top.length; i++) {
      const a = top[i - 1];
      const b = top[i];
      const order = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.pages - a.pages || b.occurrences - a.occurrences;
      expect(order, `rank ${a.rank} before ${b.rank}:\n${listing}`).toBeLessThanOrEqual(0);
    }
    expect(new Set(top.map((t) => `${t.ruleId}|${t.severity}`)).size, "one issue per rule (and severity)").toBe(top.length);
  });

  it("top issues agree with the findings (rule, action, severity, pages, occurrences)", () => {
    const findings = allFindings();
    const crawled = run.sitemap().pages.length;
    for (const t of M().summary.topIssues) {
      const fs_ = findings.filter((f) => f.ruleId === t.ruleId);
      expect(fs_.length, `${t.ruleId} exists in the action results`).toBeGreaterThan(0);
      expect(fs_[0].actionId).toBe(t.actionId);
      expect(fs_.map((f) => f.severity), t.ruleId).toContain(t.severity);
      // pages affected: at least the distinct pages the findings point at, at most the crawled pages
      const pages = new Set(fs_.map((f) => f.pageId ?? (f.url ? pathOf(f.url) : "?")));
      expect(t.pages, `${t.ruleId} pages`).toBeGreaterThanOrEqual(pages.size);
      expect(t.pages, `${t.ruleId} pages`).toBeLessThanOrEqual(crawled);
      expect(t.occurrences, `${t.ruleId} occurrences`).toBeGreaterThanOrEqual(fs_.length);
      for (const k of ["title", "plainTitle", "whatItMeans", "recommendation"] as const) expect(t[k].trim().length, `${t.ruleId}.${k}`).toBeGreaterThan(3);
      expect(t.plainTitle, "client wording carries no rule id").not.toContain(t.ruleId);
    }
  });

  it("no rule left out of the top issues outranks the last one included", () => {
    const top = M().summary.topIssues;
    const included = new Set(top.map((t) => t.ruleId));
    const last = top[top.length - 1];
    const byRule = new Map<string, Finding[]>();
    for (const f of allFindings()) byRule.set(f.ruleId, [...(byRule.get(f.ruleId) ?? []), f]);
    const missing: string[] = [];
    for (const [rule, fs_] of byRule) {
      if (included.has(rule)) continue;
      const rank = Math.min(...fs_.map((f) => SEVERITY_RANK[f.severity]));
      if (rank === SEVERITY_RANK.info) continue; // info is never a top issue
      const pagesLowerBound = new Set(fs_.map((f) => f.pageId ?? f.url ?? "?")).size;
      if (top.length < 10) missing.push(`${rule} (${fs_[0].severity}) is missing although only ${top.length} issues are listed`);
      else if (rank < SEVERITY_RANK[last.severity]) missing.push(`${rule}: more severe than the last issue (${last.ruleId}, ${last.severity})`);
      else if (rank === SEVERITY_RANK[last.severity] && pagesLowerBound > last.pages)
        missing.push(`${rule}: same severity as ${last.ruleId} but ≥ ${pagesLowerBound} pages > ${last.pages}`);
    }
    expect(missing).toEqual([]);
  });

  it("scores: one per category, 0–100 or null, each with a basis; null where nothing ran", () => {
    const scores = M().summary.scores;
    expect(scores.length).toBeGreaterThan(0);
    expect(new Set(scores.map((s) => s.category)).size).toBe(scores.length);
    for (const s of scores) {
      expect(s.basis.trim().length, `${s.category} basis`).toBeGreaterThan(5);
      if (s.score !== null) {
        expect(s.score, s.category).toBeGreaterThanOrEqual(0);
        expect(s.score, s.category).toBeLessThanOrEqual(100);
      }
    }
    const of = (c: string) => scores.find((s) => s.category.toLowerCase() === c);
    expect(of("functional")?.score ?? null, "smoke, links and form-validation ran").not.toBeNull();
    expect(of("security")?.score ?? null, "headers ran").not.toBeNull();
    for (const c of ["accessibility", "performance"]) if (of(c)) expect(of(c)!.score, `${c}: nothing ran`).toBeNull();
    // the fixture has real problems: the functional score cannot be perfect
    expect(of("functional")!.score!).toBeLessThan(100);
  });

  it("narrative: template-written (no API key), non-empty, no rule ids", () => {
    expect(M().summary.narrative.source).toBe("template");
    expect(M().summary.narrative.text.trim().length).toBeGreaterThan(40);
    for (const f of allFindings()) expect(M().summary.narrative.text).not.toContain(f.ruleId);
  });
});

describe("sections", () => {
  it("one section per action of the run, in catalog order", () => {
    const catalog = createRegistry().list().map((d) => d.id);
    const inRun = new Set(run.state.actions.map((a) => a.id));
    expect(M().sections.map((s) => s.actionId)).toEqual(catalog.filter((id) => inRun.has(id)));
  });

  it("each section has the action's status, a method text and its metrics", () => {
    for (const s of M().sections) {
      const a = run.state.actions.find((x) => x.id === s.actionId)!;
      expect(s.status, s.actionId).toBe(a.status);
      expect(s.label, s.actionId).toBe(a.label);
      expect(s.method.trim().length, `${s.actionId} method`).toBeGreaterThan(20);
      if (TEST_ACTIONS.includes(s.actionId)) expect(s.metrics.length, `${s.actionId} metrics`).toBeGreaterThan(0);
    }
  });

  it("section tests equal the action's summary.tests", () => {
    for (const s of M().sections) {
      if (!run.hasResult(s.actionId)) continue;
      const tests = run.result(s.actionId).summary.tests;
      if (tests) expect(s.tests, s.actionId).toEqual(tests);
    }
  });

  it("finding groups: exactly the rules the action reported, enriched from the rule catalog", () => {
    for (const id of TEST_ACTIONS) {
      const s = M().sections.find((x) => x.actionId === id)!;
      const findings = run.result(id).findings;
      expect(s.findings.map((g) => g.ruleId).sort(), id).toEqual([...new Set(findings.map((f) => f.ruleId))].sort());
      for (const g of s.findings) {
        const fs_ = findings.filter((f) => f.ruleId === g.ruleId);
        expect(fs_.map((f) => f.severity), g.ruleId).toContain(g.severity);
        expect(g.affected.length, `${g.ruleId} affected`).toBeGreaterThan(0);
        expect(g.occurrences, `${g.ruleId} occurrences`).toBeGreaterThanOrEqual(fs_.length);
        for (const k of ["title", "plainTitle", "whatItMeans", "whyItMatters", "impact", "recommendation"] as const)
          expect(g[k].trim().length, `${g.ruleId}.${k} (from RULES)`).toBeGreaterThan(3);
        expect(g.plainTitle).not.toContain(g.ruleId);
      }
    }
  });

  it("the rule catalog has an entry for every rule id the run emitted", async () => {
    const { RULES } = await import("@/lib/report/rules");
    const missing = [...new Set(allFindings().map((f) => f.ruleId))].filter((id) => !RULES[id]);
    expect(missing).toEqual([]);
  });

  it("visuals: files exist; form-validation shows its case matrix as a table", () => {
    for (const s of M().sections)
      for (const v of s.visuals) {
        if (v.file) expect(fs.existsSync(path.join(run.runDir, v.file)), `${s.actionId}: ${v.file}`).toBe(true);
        if (v.kind === "table") {
          expect(v.table?.columns.length ?? 0, `${s.actionId}: ${v.title}`).toBeGreaterThan(0);
          for (const row of v.table!.rows) expect(row.length).toBe(v.table!.columns.length);
        }
      }
    const fv = M().sections.find((s) => s.actionId === "form-validation")!;
    expect(fv.visuals.some((v) => v.kind === "table" && (v.table?.rows.length ?? 0) > 0)).toBe(true);
  });
});

describe("site map and per-page appendix", () => {
  it("site map: the crawled pages, sources, dangerous links skipped", () => {
    const sm = run.sitemap();
    expect(M().siteMap.pages).toBe(sm.pages.length);
    expect(M().siteMap.pages).toBe(12);
    expect(M().siteMap.rows.map((r) => r.pageId).sort()).toEqual(sm.pages.map((p) => p.id).sort());
    const statusOf = (p: string) => M().siteMap.rows.find((r) => pathOf(r.url) === p)?.status;
    expect(statusOf("/qa/missing")).toBe(404);
    expect(statusOf("/qa/server-error")).toBe(500);
    expect(M().siteMap.sources.seed).toBeGreaterThanOrEqual(1);
    expect(M().siteMap.sources.link).toBeGreaterThan(5);
    expect(M().siteMap.sources.sitemap).toBe(0); // discover ran with useSitemap: false
    // "Sign out" → /qa/logout is never crawled, and the report says so
    const logout = M().siteMap.dangerousSkipped.find((d) => pathOf(d.url) === "/qa/logout");
    expect(logout, JSON.stringify(M().siteMap.dangerousSkipped)).toBeTruthy();
    if (logout!.label !== null) expect(logout!.label).toMatch(/sign out/i);
    expect(logout!.matched.length).toBeGreaterThan(0);
    // …and the dangerous form form-validation skipped ("Delete account") is listed too (lead decision)
    expect(M().siteMap.dangerousSkipped.some((d) => /delete account/i.test(d.label ?? "")), JSON.stringify(M().siteMap.dangerousSkipped)).toBe(true);
    expect(M().siteMap.notCrawled.dangerous ?? 0).toBeGreaterThanOrEqual(1);
    expect(M().siteMap.rows.some((r) => pathOf(r.url) === "/qa/logout")).toBe(false);
  });

  it("site map image: report/site-map.png is rendered", () => {
    expect(M().siteMap.graphImage).toBeTruthy();
    const file = path.join(run.runDir, M().siteMap.graphImage!);
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.readFileSync(file).subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  });

  it("appendix: one entry per crawled page", () => {
    const sm = run.sitemap();
    expect(M().pages.map((p) => p.pageId).sort()).toEqual(sm.pages.map((p) => p.id).sort());
    for (const p of M().pages) {
      const rec = sm.pages.find((x) => x.id === p.pageId)!;
      expect(p.status, p.pageId).toBe(rec.status);
      if (p.screenshot) expect(fs.existsSync(path.join(run.runDir, p.screenshot)), p.screenshot).toBe(true);
    }
  });

  it("site map rows: findings == that page's appendix findings (a finding counts on every page it affects)", () => {
    for (const r of M().siteMap.rows) {
      const page = M().pages.find((p) => p.pageId === r.pageId);
      expect(page, r.pageId).toBeTruthy();
      expect(r.findings, r.pageId).toBe(page!.findings.length);
    }
    // grouped findings (e.g. one missing-CSP finding for 11 pages) are listed on each affected page
    const csp = M().pages.filter((p) => p.findings.some((f) => /csp|content-security/i.test(f.ruleId)));
    expect(csp.length, "pages listing the missing-CSP finding").toBeGreaterThan(1);
  });

  it("appendix: every finding that names a page is listed on that page", () => {
    const missing: string[] = [];
    for (const f of allFindings()) {
      if (!f.pageId) continue;
      const page = M().pages.find((p) => p.pageId === f.pageId);
      if (!page?.findings.some((x) => x.ruleId === f.ruleId)) missing.push(`${f.ruleId} on ${f.pageId}`);
    }
    expect(missing).toEqual([]);
  });

  it("appendix: forms inventory (signup form fields, no values)", () => {
    const signup = M().pages.find((p) => pathOf(p.url) === "/qa/signup")!;
    const form = signup.forms.find((f) => f.id === "signup");
    expect(form, JSON.stringify(signup.forms)).toBeTruthy();
    expect(form!.method.toUpperCase()).toBe("POST");
    expect(form!.fields.length).toBeGreaterThanOrEqual(5);
    expect(form!.fields.some((f) => f.type === "password" && f.required)).toBe(true);
    const account = M().pages.find((p) => pathOf(p.url) === "/qa/account")!;
    expect(account.forms.some((f) => f.id === "delete-account")).toBe(true);
  });
});

describe("methodology", () => {
  it("one text per action of the run, plus the known limits (PLAN §6)", () => {
    for (const a of run.state.actions) {
      const c = M().methodology.checks.find((x) => x.actionId === a.id);
      expect(c, `methodology for ${a.id}`).toBeTruthy();
      expect(c!.text.trim().length, a.id).toBeGreaterThan(20);
    }
    expect(M().methodology.limits.length).toBeGreaterThanOrEqual(3);
    const limits = M().methodology.limits.join("\n");
    expect(limits).toMatch(/real data|hidden states|feature flags|business conditions/i);
    expect(limits).toMatch(/guard|destructive/i);
  });
});

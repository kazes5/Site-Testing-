// Integration: a Starter-tests run (discover, extract, smoke, links, form-validation, headers)
// on the fixture /qa/ section through RunManager, then the report model is checked against
// the action results on disk, and generateReport() is checked end to end.
import fs from "fs";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActionResultResponse } from "@/lib/actions/results";
import type { ExtractData } from "@/lib/extract/types";
import { SEVERITIES, Severity } from "@/lib/actions/types";
import { buildReportAfterRun, createRegistry } from "@/lib/runs";
import { RunManager } from "@/lib/runs/runManager";
import { readRunState } from "@/lib/runs/runStore";
import type { RunState } from "@/lib/runs/types";
import { generateReport, readReport } from "@/lib/report";
import { buildReport } from "@/lib/report/build";
import { RULES } from "@/lib/report/rules";
import type { ReportModel } from "@/lib/report/types";
import type { Sitemap } from "@/lib/types";
import { startFixtureSite, FixtureSite } from "../fixtures/site";
import { useTempDataDir } from "./helpers";

const STARTER = ["discover", "extract", "smoke", "links", "form-validation", "headers"];
const ENV_KEYS = ["ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "SE_REPORT_AI"];

let site: FixtureSite;
let manager: RunManager;
let runId = "";
let runDir = "";
let state: RunState;
let model: ReportModel;
let results: Map<string, ActionResultResponse>;
const savedEnv: Record<string, string | undefined> = {};

beforeAll(async () => {
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k]; // never call an LLM from tests
  }
  site = await startFixtureSite();
  useTempDataDir();
  manager = new RunManager({ registry: createRegistry(), onRunFinished: (s) => buildReportAfterRun(s, manager) });
  const created = manager.createRun({
    url: `${site.url}qa/`,
    actions: [{ id: "discover", options: { useSitemap: false } }, { id: "smoke" }, { id: "links" }, { id: "form-validation" }, { id: "headers" }],
    settings: { maxPages: 30, maxDepth: 2 },
    attestation: true,
  });
  runId = created.runId;
  runDir = path.join(process.env.SE_DATA_DIR!, "runs", runId);
  await manager.idle();
  state = readRunState(runId)!;
  results = new Map();
  for (const a of state.actions) {
    const file = path.join(runDir, "actions", a.id, "result.json");
    if (fs.existsSync(file)) results.set(a.id, JSON.parse(fs.readFileSync(file, "utf-8")));
  }
  model = await buildReport(runDir, { narrativeProvider: null });
  if (process.env.SE_REPORT_DUMP) fs.writeFileSync(process.env.SE_REPORT_DUMP, JSON.stringify(model, null, 2));
}, 240_000);

afterAll(() => {
  site?.close();
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

const allFindings = () => Array.from(results.values()).flatMap((r) => r.findings);

describe("report model from a Starter run on the fixture /qa/ section", () => {
  it("ran every Starter action", () => {
    expect(state.actions.map((a) => [a.id, a.status])).toEqual(expect.arrayContaining(STARTER.map((id) => [id, "succeeded"])));
    expect(model.run).toMatchObject({ runId, host: "127.0.0.1", hostLabel: "production", status: state.status });
    expect(model.run.durationMs).toBeGreaterThan(0);
  });

  it("finding counts equal the sums over the action results", () => {
    const expected = Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<Severity, number>;
    for (const r of results.values()) for (const s of SEVERITIES) expected[s] += r.summary.findingCounts[s];
    expect(model.summary.findingCounts).toEqual(expected);
    const byFindings = Object.fromEntries(SEVERITIES.map((s) => [s, allFindings().filter((f) => f.severity === s).length]));
    expect(model.summary.findingCounts).toEqual(byFindings);
    expect(allFindings().length).toBeGreaterThan(10);
  });

  it("test totals equal the sums over the action results", () => {
    const expected = { passed: 0, failed: 0, skipped: 0 };
    for (const r of results.values()) {
      expected.passed += r.summary.tests?.passed ?? 0;
      expected.failed += r.summary.tests?.failed ?? 0;
      expected.skipped += r.summary.tests?.skipped ?? 0;
    }
    expect(model.summary.tests).toEqual(expected);
    expect(expected.passed + expected.failed).toBeGreaterThan(0);
    expect(expected.failed).toBeGreaterThan(0); // the fixture has broken pages and a form without validation
  });

  it("ranks at most 10 top issues by severity, then pages affected", () => {
    const top = model.summary.topIssues;
    expect(top.length).toBeGreaterThan(0);
    expect(top.length).toBeLessThanOrEqual(10);
    expect(top.map((i) => i.rank)).toEqual(top.map((_, i) => i + 1));
    const order = ["critical", "serious", "moderate", "minor"];
    for (let k = 1; k < top.length; k++) {
      const a = order.indexOf(top[k - 1].severity);
      const b = order.indexOf(top[k].severity);
      expect(a <= b, `${top[k - 1].ruleId} before ${top[k].ruleId}`).toBe(true);
      if (a === b) expect(top[k - 1].pages).toBeGreaterThanOrEqual(top[k].pages);
    }
    expect(new Set(top.map((i) => i.ruleId)).size).toBe(top.length);
    for (const i of top) {
      const fs_ = allFindings().filter((f) => f.ruleId === i.ruleId);
      expect(fs_.length).toBeGreaterThan(0);
      expect(i.occurrences).toBe(fs_.reduce((a, f) => a + (f.occurrences ?? 1), 0));
      expect(i.plainTitle).toBe(RULES[i.ruleId].plainTitle);
    }
    // Missing security headers affect every page except /qa/secure-headers: the widest issues.
    const csp = top.find((i) => i.ruleId === "headers:missing-csp")!;
    expect(csp.pages).toBe(model.siteMap.pages - 1);
  });

  it("has one section per action, in catalog order, matching each result", () => {
    expect(model.sections.map((s) => s.actionId)).toEqual(STARTER);
    for (const s of model.sections) {
      const r = results.get(s.actionId)!;
      expect(s.status).toBe("succeeded");
      expect(s.method.length).toBeGreaterThan(20);
      expect(s.metrics).toEqual(r.summary.metrics);
      if (r.summary.tests) expect(s.tests).toEqual(r.summary.tests);
      expect(s.findings.map((g) => g.ruleId).sort()).toEqual(Array.from(new Set(r.findings.map((f) => f.ruleId))).sort());
      expect(s.findings.reduce((a, g) => a + g.affected.length, 0)).toBe(r.findings.length);
      expect(s.findings.reduce((a, g) => a + g.occurrences, 0)).toBe(r.findings.reduce((a, f) => a + (f.occurrences ?? 1), 0));
    }
  });

  it("includes the action visuals (case matrix, header matrix, broken links, failing pages)", () => {
    const section = (id: string) => model.sections.find((s) => s.actionId === id)!;
    const matrix = section("form-validation").visuals.find((v) => v.title === "Validation results per form")!;
    expect(matrix.table!.columns[0]).toBe("Form");
    expect(matrix.table!.rows.find((r) => String(r[0]).startsWith("signup-nv"))!.some((c) => String(c).startsWith("Fail"))).toBe(true);
    expect(matrix.table!.rows.find((r) => String(r[0]).startsWith("signup ("))!.slice(1).every((c) => String(c).startsWith("Pass") || c === "Not tested")).toBe(true);
    expect(section("form-validation").visuals.find((v) => v.title === "Forms not tested")!.table!.rows.some((r) => String(r[0]).startsWith("delete-account"))).toBe(true);
    const headers = section("headers").visuals.find((v) => v.title === "Security headers per page")!;
    expect(headers.table!.rows.find((r) => r[0] === "/qa/secure-headers")!.slice(2)).toEqual(["n/a", "OK", "OK", "OK", "OK", "OK"]);
    const cookies = section("headers").visuals.find((v) => v.kind === "table" && v.title.startsWith("Cookies"))!;
    expect(cookies.table!.rows.find((r) => r[0] === "sid")!.slice(1, 4)).toEqual(["No", "No", "Not set"]);
    const broken = section("links").visuals.find((v) => v.title === "Broken links")!;
    expect(broken.table!.rows.map((r) => r[0])).toEqual(expect.arrayContaining([`${site.url}qa/missing`, `${site.url}qa/server-error`]));
    expect(section("smoke").visuals.find((v) => v.title === "Pages with problems")!.table!.rows.map((r) => r[0])).toContain("/qa/console");
  });

  it("builds the per-page appendix and site map rows from the crawl", () => {
    const sitemap: Sitemap = JSON.parse(fs.readFileSync(path.join(runDir, "sitemap.json"), "utf-8"));
    const extract = results.get("extract")!.data as ExtractData;
    expect(model.pages.map((p) => p.pageId)).toEqual(sitemap.pages.map((p) => p.id));
    expect(model.siteMap.pages).toBe(sitemap.pages.length);
    expect(model.siteMap.rows.map((r) => r.pageId)).toEqual(sitemap.pages.map((p) => p.id));
    for (const page of model.pages) {
      // every finding that names this page is listed on it
      const named = allFindings().filter((f) => f.pageId === page.pageId);
      for (const f of named) expect(page.findings.some((x) => x.ruleId === f.ruleId && x.title === f.title)).toBe(true);
      expect(page.forms.length).toBe(extract.pages[page.pageId]?.forms.length ?? 0);
      const row = model.siteMap.rows.find((r) => r.pageId === page.pageId)!;
      expect(row.findings).toBe(page.findings.length);
      expect(row.forms).toBe(page.forms.length);
    }
    const signup = model.pages.find((p) => p.url.endsWith("/qa/signup"))!;
    expect(signup.forms[0].fields.map((f) => f.name)).toEqual(["email", "password", "age", "zip", "nickname"]);
    // a missing header is listed on each page that lacks it
    expect(model.pages.filter((p) => p.findings.some((f) => f.ruleId === "headers:missing-csp")).length).toBe(sitemap.pages.length - 1);
    expect(model.siteMap.sources.seed).toBe(1);
    expect(model.siteMap.sources.link).toBeGreaterThanOrEqual(sitemap.pages.length - 1);
  });

  it("lists the dangerous links and forms that were skipped", () => {
    const skipped = model.siteMap.dangerousSkipped;
    expect(skipped.some((d) => d.url.endsWith("/qa/logout"))).toBe(true);
    expect(skipped.some((d) => d.label === "Delete account" && d.url.endsWith("/qa/account"))).toBe(true);
    expect(model.siteMap.notCrawled.dangerous).toBeGreaterThanOrEqual(1);
    expect(skipped.filter((d) => d.url.endsWith("/qa/logout"))).toEqual([expect.objectContaining({ label: "Sign out" })]); // crawl + link checker merged
  });

  it("has a rule catalog entry for every rule id the run emitted", () => {
    const ids = Array.from(new Set(allFindings().map((f) => f.ruleId)));
    expect(ids.length).toBeGreaterThan(8);
    expect(ids.filter((id) => !RULES[id])).toEqual([]);
    for (const s of model.sections) for (const g of s.findings) expect(g.whatItMeans).toBe(RULES[g.ruleId].whatItMeans);
  });

  it("scores Functional and Security, and nothing else", () => {
    const score = (c: string) => model.summary.scores.find((s) => s.category === c)!;
    expect(model.summary.scores.map((s) => s.category)).toEqual(["Functional", "Robustness", "Accessibility", "Performance", "Security"]);
    for (const c of ["Functional", "Security"]) {
      expect(score(c).score).toBeGreaterThanOrEqual(0);
      expect(score(c).score).toBeLessThan(100);
      expect(score(c).basis).toMatch(/100 − \(/);
    }
    expect(score("Functional").basis).toMatch(/test pass rate/);
    for (const c of ["Robustness", "Accessibility", "Performance"]) expect(score(c).score).toBeNull();
  });

  it("is read-only: no production notice, a template narrative, methodology for every action", () => {
    expect(model.safety).toMatchObject({ interactiveMode: "read-only", productionNotice: null, intrusiveAllowed: false });
    expect(model.summary.narrative.source).toBe("template");
    expect(model.summary.narrative.text).toMatch(/read-only mode/);
    expect(model.summary.narrative.text).not.toMatch(/(smoke|links|headers|form-validation):/);
    expect(model.methodology.checks.map((c) => c.actionId)).toEqual(STARTER);
    expect(model.methodology.limits.length).toBeGreaterThanOrEqual(5);
  });

  it("copies no secrets", () => {
    const json = JSON.stringify(model);
    expect(json).not.toContain("abc123"); // value of the insecure "sid" cookie
    expect(json).not.toMatch(/set-cookie:\s*sid=/i);
    // the dummy password typed by form-validation never appears in clear text
    const typed = (results.get("form-validation")!.data as { forms: { cases: { field?: string; value?: string }[] }[] }).forms
      .flatMap((f) => f.cases)
      .filter((c) => /password/i.test(c.field ?? ""));
    for (const c of typed) expect(c.value === undefined || c.value === "" || c.value === "[REDACTED]").toBe(true);
  });

  it("generateReport() writes report/report.json and the run emitted report_ready", async () => {
    const events = manager.eventLog(runId).readSince(0);
    const ready = events.find((e) => e.type === "report_ready");
    expect(ready).toBeDefined();
    expect((ready as { error?: string }).error).toBeUndefined();
    const generated = await generateReport(runDir);
    const file = path.join(runDir, "report", "report.json");
    expect(fs.existsSync(file)).toBe(true);
    expect(readReport(runDir)).toEqual(JSON.parse(JSON.stringify(generated)));
    expect(generated.summary.findingCounts).toEqual(model.summary.findingCounts);
    expect(generated.sections.map((s) => s.actionId)).toEqual(model.sections.map((s) => s.actionId));
  });
});

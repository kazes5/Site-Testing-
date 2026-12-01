// Acceptance: the "Starter tests" preset end to end through RunManager (Phase 2 exit criterion),
// with per-action findings matched against the /qa/ ground truth.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FormValidationData, HeadersData, LinksData, SmokeData } from "@/lib/actions/results";
import { SEVERITIES } from "@/lib/actions/types";
import { countOf, findingIsOn, findingsByRule, pathOf, QaEnv, QaRun, runQa, startQaEnv, STARTER_PRESET } from "./helpers";

let env: QaEnv;
let run: QaRun;

beforeAll(async () => {
  env = await startQaEnv();
  run = await runQa(env, STARTER_PRESET);
});
afterAll(() => env?.close());

/** QA paths of the pages the findings of an action point at. */
function affectedPaths(actionId: string, rule?: string | RegExp): string[] {
  const r = run.result(actionId);
  const findings = rule ? findingsByRule(r.findings, rule) : r.findings;
  const out = new Set<string>();
  for (const f of findings) {
    const p = f.url ? pathOf(f.url) : f.pageId ? run.pathOfPage(f.pageId) : undefined;
    if (p) out.add(p);
  }
  return [...out].sort();
}

describe("Starter tests preset", () => {
  it("runs discover, extract, smoke, links, form-validation and headers to success", () => {
    expect(run.state.actions.map((a) => a.id).sort()).toEqual([...STARTER_PRESET].sort());
    for (const a of run.state.actions) expect(`${a.id}: ${a.status}${a.error ? ` (${a.error})` : ""}`).toBe(`${a.id}: succeeded`);
    expect(run.state.status).toBe("completed");
    expect(run.state.safety).toMatchObject({ hostLabel: "production", interactiveMode: "read-only" });
    // 12 pages: /qa/logout ("Sign out") is skipped as dangerous, never crawled
    expect(run.sitemap().pages).toHaveLength(12);
    expect(run.sitemap().pages.some((p) => pathOf(p.url) === "/qa/logout")).toBe(false);
    expect(env.site.dangerousHits).toEqual([]);
  });

  it("smoke: exactly /qa/console, /qa/server-error and /qa/missing fail", () => {
    const smoke = run.result<SmokeData>("smoke");
    expect(smoke.data.pages.filter((p) => !p.passed).map((p) => pathOf(p.url)).sort()).toEqual(["/qa/console", "/qa/missing", "/qa/server-error"]);
    expect(affectedPaths("smoke")).toEqual(["/qa/console", "/qa/missing", "/qa/server-error"]);
    expect(findingsByRule(smoke.findings, "smoke:http-error").some((f) => findingIsOn(f, run, "/qa/server-error"))).toBe(true);
  });

  it("links: exactly /qa/missing and /qa/server-error are broken, one redirect chain", () => {
    const links = run.result<LinksData>("links");
    expect(links.data.broken).toBe(2);
    expect(links.data.links.filter((l) => !l.ok && l.checkedWith !== "skipped").map((l) => pathOf(l.url)).sort()).toEqual(["/qa/missing", "/qa/server-error"]);
    expect(findingsByRule(links.findings, "links:redirect-chain")).toHaveLength(1);
    const brokenFindings = links.findings.filter((f) => f.ruleId !== "links:redirect-chain");
    const text = JSON.stringify(brokenFindings);
    expect(text).toContain("/qa/missing");
    expect(text).toContain("/qa/server-error");
    expect(text).not.toContain("127.0.0.1:1/dead"); // external not checked by default
  });

  it("headers: grouped missing-header findings, no-https and the sid cookie", () => {
    const headers = run.result<HeadersData>("headers");
    const rules = headers.findings.map((f) => f.ruleId);
    for (const re of [/csp|content-security/i, /frame/i, /nosniff|content-type-options/i, /referrer/i, /^headers:no-https$/, /httponly/i, /samesite/i])
      expect(rules.some((r) => re.test(r)), `${re} in ${rules.join(", ")}`).toBe(true);
    // grouped: far fewer findings than pages × headers
    expect(headers.findings.length).toBeLessThan(headers.data.pages.length * 4);
    expect(headers.findings.some((f) => findingIsOn(f, run, "/qa/secure-headers") && /csp|frame|nosniff|referrer/i.test(f.ruleId))).toBe(false);
  });

  it("form-validation: only /qa/signup-novalidate has findings; account form skipped; nothing sent", () => {
    const fv = run.result<FormValidationData>("form-validation");
    expect(affectedPaths("form-validation")).toEqual(["/qa/signup-novalidate"]);
    expect(findingsByRule(fv.findings, "form-validation:required-not-enforced").length).toBeGreaterThan(0);
    expect(fv.data.forms.find((f) => f.formId === "delete-account")?.skippedReason).toBeTruthy();
    expect(fv.data.mutatingRequestsSent).toBe(0);
    expect(env.site.mutations).toEqual([]);
    expect(env.site.dangerousHits).toEqual([]);
  });

  it("finding counts per action match the summaries; every finding is complete", () => {
    for (const id of ["smoke", "links", "form-validation", "headers"]) {
      const r = run.result(id);
      expect(countOf(r.summary), id).toBe(r.findings.length);
      expect(r.findings.length, `${id} has findings on the QA fixture`).toBeGreaterThan(0);
      const state = run.state.actions.find((a) => a.id === id)!;
      expect(state.summary?.findingCounts, id).toEqual(r.summary.findingCounts);
      for (const f of r.findings) {
        expect(f.actionId).toBe(id);
        expect(f.id).toMatch(/^[0-9a-f]{16}$/);
        expect(f.ruleId.startsWith(`${id}:`), f.ruleId).toBe(true);
        expect(SEVERITIES).toContain(f.severity);
        expect(f.title.length, f.ruleId).toBeGreaterThan(3);
        expect(f.description.length, f.ruleId).toBeGreaterThan(10);
        expect(f.recommendation.length, f.ruleId).toBeGreaterThan(10);
      }
      // ids unique within an action
      expect(new Set(r.findings.map((f) => f.id)).size, id).toBe(r.findings.length);
    }
    // finding events were streamed for every persisted finding
    const streamed = run.events.filter((e) => e.type === "finding").length;
    const persisted = ["smoke", "links", "form-validation", "headers"].reduce((a, id) => a + run.result(id).findings.length, 0);
    expect(streamed).toBe(persisted);
  });

  it("test actions report tests in their summaries", () => {
    for (const id of ["smoke", "form-validation"]) {
      const r = run.result<SmokeData | FormValidationData>(id);
      const recs = r.data.records;
      const n = (s: string) => recs.filter((x) => x.status === s).length;
      expect(r.summary.tests, id).toEqual({ passed: n("passed"), failed: n("failed"), skipped: n("skipped") });
    }
  });

  it("finding ids are stable across runs of the same site", async () => {
    const again = await runQa(env, ["smoke", "headers"]);
    for (const id of ["smoke", "headers"]) {
      const a = run.result(id).findings.map((f) => f.id).sort();
      const b = again.result(id).findings.map((f) => f.id).sort();
      expect(b, id).toEqual(a);
    }
  });
});

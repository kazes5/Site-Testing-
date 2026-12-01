// Acceptance: smoke (page collector on discover) against the /qa/ ground truth.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SmokeData, SmokePage } from "@/lib/actions/results";
import { actionStatuses, findingIsOn, findingsByRule, QaEnv, QaRun, ResultFile, runQa, samePath, startQaEnv } from "./helpers";

let env: QaEnv;
let run: QaRun;
let smoke: ResultFile<SmokeData>;

beforeAll(async () => {
  env = await startQaEnv();
  run = await runQa(env, ["smoke"]);
  smoke = run.result<SmokeData>("smoke");
});
afterAll(() => env?.close());

const page = (p: string): SmokePage => {
  const found = smoke.data.pages.find((x) => samePath(x.url, p));
  if (!found) throw new Error(`smoke has no page for ${p} (pages: ${smoke.data.pages.map((x) => x.url).join(", ")})`);
  return found;
};
const FAILING = ["/qa/console", "/qa/server-error", "/qa/missing"];

describe("smoke", () => {
  it("runs as a page collector on discover and succeeds", () => {
    expect(actionStatuses(run.state)).toMatchObject({ discover: "succeeded", smoke: "succeeded" });
    const def = env.registry.get("smoke")!;
    expect(def).toMatchObject({ kind: "page-collector", risk: "passive", dependsOn: ["discover"] });
    // one smoke page per crawled page
    expect(smoke.data.pages.map((p) => p.pageId).sort()).toEqual(run.sitemap().pages.map((p) => p.id).sort());
  });

  it("/qa/console fails with the console error, the uncaught error, the 404 image and the 500 fetch", () => {
    const p = page("/qa/console");
    expect(p.status).toBe(200);
    expect(p.passed).toBe(false);
    expect(p.consoleErrors.some((m) => m.includes("boom"))).toBe(true);
    expect(p.pageErrors.some((m) => m.includes("uncaught kaboom"))).toBe(true);
    const failed = p.failedRequests.map((r) => ({ path: new URL(r.url, env.site.url).pathname, status: r.status }));
    expect(failed).toEqual(expect.arrayContaining([{ path: "/qa/missing.png", status: 404 }, { path: "/qa/api/fail", status: 500 }]));
    expect(p.failedRequests.find((r) => r.url.includes("/qa/missing.png"))?.resourceType).toBe("image");
    expect(p.failedRequests.find((r) => r.url.includes("/qa/api/fail"))?.resourceType).toBe("fetch");
    const findings = smoke.findings.filter((f) => findingIsOn(f, run, "/qa/console"));
    expect(findings.length).toBeGreaterThan(0);
    const text = JSON.stringify(findings);
    expect(text).toContain("boom");
    expect(text).toContain("uncaught kaboom");
    expect(text).toContain("/qa/missing.png");
    expect(text).toContain("/qa/api/fail");
  });

  it("main document 500 → smoke:http-error (/qa/server-error)", () => {
    const p = page("/qa/server-error");
    expect(p.status).toBe(500);
    expect(p.passed).toBe(false);
    const f = findingsByRule(smoke.findings, "smoke:http-error").filter((x) => findingIsOn(x, run, "/qa/server-error"));
    expect(f).toHaveLength(1);
    expect(["critical", "serious"]).toContain(f[0].severity);
    expect(f[0].recommendation.length).toBeGreaterThan(10);
  });

  it("main document 404 → smoke:http-* finding (/qa/missing)", () => {
    const p = page("/qa/missing");
    expect(p.status).toBe(404);
    expect(p.passed).toBe(false);
    expect(findingsByRule(smoke.findings, /^smoke:http/).filter((x) => findingIsOn(x, run, "/qa/missing"))).toHaveLength(1);
  });

  it("healthy pages pass with no findings", () => {
    const healthy = smoke.data.pages.filter((p) => !FAILING.some((f) => samePath(p.url, f)));
    expect(healthy.length).toBeGreaterThanOrEqual(9);
    for (const p of healthy) {
      expect(p, p.url).toMatchObject({ passed: true, consoleErrors: [], pageErrors: [], failedRequests: [], mixedContent: [] });
      expect(p.status, p.url).toBeLessThan(400);
      expect(smoke.findings.filter((f) => findingIsOn(f, run, p.url)), p.url).toEqual([]);
    }
    expect(smoke.data.pages.filter((p) => !p.passed).map((p) => new URL(p.url).pathname).sort()).toEqual([...FAILING].sort());
  });

  it("produces one test per page, with records whose ids and statuses match", () => {
    const { tests, records } = smoke.data;
    expect(tests.length).toBe(smoke.data.pages.length);
    expect(new Set(tests.map((t) => t.id)).size).toBe(tests.length);
    for (const t of tests) {
      expect(t.actionId).toBe("smoke");
      expect(t.tags).toContain("smoke");
      expect(t.steps[0]).toMatchObject({ op: "goto" });
      expect(t.steps.some((s) => s.op === "expectStatus")).toBe(true);
    }
    expect(records.map((r) => r.id).sort()).toEqual(tests.map((t) => t.id).sort());
    for (const r of records) {
      const t = tests.find((x) => x.id === r.id)!;
      expect(r.actionId).toBe("smoke");
      const p = smoke.data.pages.find((x) => x.pageId === (r.pageId ?? t.pageId))!;
      expect(p, `record ${r.id} has a page`).toBeTruthy();
      expect(r.status, p.url).toBe(p.passed ? "passed" : "failed");
    }
    const failed = records.filter((r) => r.status === "failed").length;
    expect(smoke.summary.tests).toEqual({ passed: records.length - failed, failed, skipped: 0 });
    expect(failed).toBe(FAILING.length);
  });

  it("failed records carry the failing step and an error", () => {
    for (const r of smoke.data.records.filter((x) => x.status === "failed")) {
      expect(r.error, r.title).toBeTruthy();
      expect(r.steps.some((s) => s.status === "failed"), r.title).toBe(true);
    }
  });

  it("summary counts match the findings", () => {
    const counts = { critical: 0, serious: 0, moderate: 0, minor: 0, info: 0 };
    for (const f of smoke.findings) counts[f.severity]++;
    expect(smoke.summary.findingCounts).toEqual(counts);
  });
});

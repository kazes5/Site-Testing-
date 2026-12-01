// End to end: discover + smoke + export-suite + run-suite through the RunManager on the
// fixture /qa/ section. The exported suite must load and run in plain Playwright, and every
// compiled test's verdict must match what the in-app smoke action recorded.
import fs from "fs";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRegistry } from "@/lib/runs";
import { RunManager } from "@/lib/runs/runManager";
import { readRunState } from "@/lib/runs/runStore";
import type { RunSuiteData, SmokeData, SuiteData } from "@/lib/actions/results";
import type { Finding } from "@/lib/actions/types";
import { startFixtureSite, FixtureSite } from "../fixtures/site";
import { useTempDataDir } from "./helpers";

let site: FixtureSite;
let runId = "";
let runDir = "";

beforeAll(async () => {
  site = await startFixtureSite();
  useTempDataDir();
  const manager = new RunManager({ registry: createRegistry() });
  const state = manager.createRun({
    url: `${site.url}qa/`,
    actions: [{ id: "discover", options: { useSitemap: false } }, { id: "smoke" }, { id: "export-suite" }, { id: "run-suite" }],
    settings: { maxPages: 30, maxDepth: 3 },
    attestation: true,
  });
  runId = state.runId;
  runDir = path.join(process.env.SE_DATA_DIR!, "runs", runId);
  await manager.idle();
}, 300_000);

afterAll(() => site?.close());

const result = <T,>(id: string) =>
  JSON.parse(fs.readFileSync(path.join(runDir, "actions", id, "result.json"), "utf-8")) as { data: T; findings: Finding[]; summary: any };
const byPath = <T extends { url?: string; pageUrl?: string }>(items: T[], p: string) =>
  items.find((i) => new URL((i.pageUrl ?? i.url)!).pathname === p);

describe("smoke → export-suite → run-suite on the fixture /qa/ section", () => {
  it("runs every action", () => {
    const state = readRunState(runId)!;
    expect(state.actions.map((a) => [a.id, a.status, a.error ?? null])).toEqual([
      ["discover", "succeeded", null],
      ["smoke", "succeeded", null],
      ["export-suite", "succeeded", null],
      ["run-suite", "succeeded", null],
    ]);
  });

  it("smoke records the ground truth of the QA pages", () => {
    const { data, findings, summary } = result<SmokeData>("smoke");
    const consolePage = byPath(data.pages, "/qa/console")!;
    expect(consolePage.consoleErrors).toContain("boom");
    expect(consolePage.pageErrors).toEqual(["uncaught kaboom"]);
    expect(consolePage.failedRequests.map((f) => [new URL(f.url).pathname, f.status, f.resourceType]).sort()).toEqual([
      ["/qa/api/fail", 500, "fetch"],
      ["/qa/missing.png", 404, "image"],
    ]);
    expect(byPath(data.pages, "/qa/server-error")!.status).toBe(500);
    expect(byPath(data.pages, "/qa/missing")!.status).toBe(404);
    expect(byPath(data.pages, "/qa/target")!.passed).toBe(true);
    expect(byPath(data.records, "/qa/console")!.status).toBe("failed");
    expect(byPath(data.records, "/qa/target")!.status).toBe("passed");

    const rules = findings.map((f) => f.ruleId);
    expect(rules).toEqual(expect.arrayContaining(["smoke:http-error", "smoke:console-error", "smoke:page-error", "smoke:failed-resource"]));
    expect(findings.find((f) => f.ruleId === "smoke:page-error")).toMatchObject({ severity: "serious", evidence: { snippet: "uncaught kaboom" } });
    expect(findings.filter((f) => f.ruleId === "smoke:http-error").map((f) => f.evidence?.value).sort()).toEqual([404, 500]);
    expect(new Set(findings.map((f) => f.id)).size).toBe(findings.length);
    expect(summary.tests.failed).toBeGreaterThanOrEqual(3);

    // No test for the sign-out URL the crawl followed; tests and records line up 1:1.
    expect(data.tests.some((t) => t.pageUrl?.includes("/qa/logout"))).toBe(false);
    expect(data.records.map((r) => r.id)).toEqual(data.tests.map((t) => t.id));
  });

  it("exports a self-contained suite and a zip", () => {
    const { data } = result<SuiteData>("export-suite");
    const smoke = result<SmokeData>("smoke").data;
    expect(data.testCount).toBe(smoke.tests.length);
    expect(data.sources).toEqual({ smoke: smoke.tests.length });
    expect(fs.existsSync(path.join(runDir, data.zip))).toBe(true);
    const fixtures = fs.readFileSync(path.join(runDir, "suite", "fixtures.ts"), "utf-8");
    expect(fixtures).toContain('"mode": "read-only"');
    for (const f of ["playwright.config.ts", "fixtures.ts", "runtime.ts", "README.md", "manifest.json", ...data.files.map((x) => x.path.replace(/^suite\//, ""))]) {
      const text = fs.readFileSync(path.join(runDir, "suite", f), "utf-8");
      expect(text, f).not.toMatch(/from ["'](@\/|\.\.\/\.\.\/\.\.\/src|src\/)/);
    }
  });

  it("the suite runs in plain Playwright and every verdict matches the in-app smoke record", () => {
    const run = result<RunSuiteData>("run-suite").data;
    const smoke = result<SmokeData>("smoke").data;
    expect(run.records).toHaveLength(smoke.records.length);
    const inApp = new Map(smoke.records.map((r) => [r.id, r]));
    for (const r of run.records) {
      const expected = inApp.get(r.id)!;
      expect([r.pageUrl, r.status], r.error).toEqual([expected.pageUrl, expected.status]);
      // Same first failing step, same step titles.
      expect(r.steps.map((s) => [s.title, s.status])).toEqual(expected.steps.map((s) => [s.title, s.status]));
    }
    const consoleRun = byPath(run.records, "/qa/console")!;
    expect(consoleRun.status).toBe("failed");
    expect(consoleRun.error).toMatch(/console error/);
    expect(consoleRun.screenshot).toMatch(/^suite-results\//);
    expect(fs.existsSync(path.join(runDir, consoleRun.screenshot!))).toBe(true);
    expect(byPath(run.records, "/qa/target")!.status).toBe("passed");
    expect(run.stats.passed + run.stats.failed).toBe(run.records.length);
    // Read-only suite: nothing it ran sent a mutating request.
    expect(site.mutations).toEqual([]);
  });
});

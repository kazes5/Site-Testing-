// export-suite: compiles every test this run produced (any action result with data.tests, plus
// the approved AI cases) into a self-contained Playwright project under <runDir>/suite/ and
// zips it. The suite's request guard mirrors the run's interactive mode.
import fs from "fs";
import path from "path";
import { compileSuite, SUITE_DIR, SUITE_ZIP } from "../../steps/compiler";
import type { GeneratedTest } from "../../steps/types";
import { planToTests } from "../../suite/aiCases";
import type { Sitemap, TestPlan } from "../../types";
import type { ReviewData, SuiteData } from "../results";
import type { ActionDefinition } from "../types";

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")) as T;
  } catch {
    return undefined;
  }
}

/** `tests` from every actions/<id>/result.json in the run, in a stable order. */
export function collectActionTests(runDir: string): { actionId: string; tests: GeneratedTest[] }[] {
  const root = path.join(runDir, "actions");
  if (!fs.existsSync(root)) return [];
  const out: { actionId: string; tests: GeneratedTest[] }[] = [];
  for (const id of fs.readdirSync(root).sort()) {
    const result = readJson<{ data?: { tests?: unknown } }>(path.join(root, id, "result.json"));
    const tests = result?.data?.tests;
    if (Array.isArray(tests) && tests.length) out.push({ actionId: id, tests: tests as GeneratedTest[] });
  }
  return out;
}

export const exportSuiteAction: ActionDefinition<Record<string, never>, SuiteData> = {
  id: "export-suite",
  label: "Export Playwright suite",
  description:
    "Compiles the tests from smoke, link checks, form validation, headers and the approved AI cases into a runnable Playwright project (config, fixtures with the request guard, specs, visual baselines), downloadable as suite.zip for CI.",
  category: "Suite",
  kind: "site",
  risk: "passive",
  dependsOn: ["discover"],
  runsAfter: ["smoke", "links", "form-validation", "flow-tests", "fuzz", "negative-paths", "headers", "review"],
  defaultOptions: {},

  async run(ctx) {
    const tests: GeneratedTest[] = [];
    for (const group of collectActionTests(ctx.runDir)) {
      tests.push(...group.tests);
      ctx.log("info", `${group.actionId}: ${group.tests.length} test(s)`);
    }

    const sitemap = readJson<Sitemap>(path.join(ctx.runDir, "sitemap.json")) ?? null;
    const plan = ctx.artifact<ReviewData>("review")?.plan ?? readJson<TestPlan>(path.join(ctx.runDir, "test-plan.json"));
    let baselines: Record<string, string> = {};
    if (plan) {
      const ai = planToTests(plan, sitemap, { runDir: ctx.runDir, guard: ctx.guard });
      tests.push(...ai.tests);
      baselines = ai.baselines;
      for (const s of ai.skipped) ctx.log("warn", `AI case ${s.id} not exported: ${s.reason}`);
      ctx.log("info", `Approved AI cases: ${ai.tests.length} test(s)`);
    }
    if (ctx.signal.aborted) throw new Error("Run cancelled");

    const origins = Array.from(new Set([new URL(ctx.url).origin, ...(sitemap?.origin ? [sitemap.origin] : [])]));
    const result = await compileSuite(tests, {
      suiteDir: path.join(ctx.runDir, SUITE_DIR),
      guard: { mode: ctx.safety.interactiveMode, origins },
      source: { runId: ctx.runId, url: ctx.url },
      baselines,
    });
    for (const id of result.duplicates) ctx.log("warn", `Duplicate test id ${id} skipped`);
    if (result.testCount === 0) ctx.log("warn", "No tests to export: select smoke, links, form validation, headers or the AI plan");
    ctx.progress(1, 1, `${result.testCount} test(s) in ${result.files.length} file(s)`);

    return {
      dir: SUITE_DIR,
      zip: SUITE_ZIP,
      files: result.files.map((f) => ({ path: `${SUITE_DIR}/${f.path}`, tests: f.tests })),
      testCount: result.testCount,
      sources: result.sources,
    };
  },

  summarize: (d) => ({
    metrics: [
      { label: "Tests exported", value: d.testCount, tone: d.testCount ? "good" : "warn" },
      { label: "Spec files", value: d.files.length },
      ...Object.entries(d.sources).map(([id, n]) => ({ label: `From ${id}`, value: n })),
    ],
  }),
};

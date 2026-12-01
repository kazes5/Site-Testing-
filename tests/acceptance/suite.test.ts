// Acceptance: export-suite + run-suite after smoke + form-validation on a read-only (production)
// run, and the exported suite run independently in plain Playwright. Phase 2 exit criterion:
// "the exported suite passes in plain Playwright" — test for test like the in-app records.
import { execFile } from "child_process";
import fs from "fs";
import { builtinModules } from "module";
import path from "path";
import { promisify } from "util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FormValidationData, RunSuiteData, SmokeData, SuiteData } from "@/lib/actions/results";
import type { GeneratedTest, TestRecord } from "@/lib/steps/types";
import { actionStatuses, listFiles, QaEnv, QaRun, REPO_ROOT, runQa, startQaEnv } from "./helpers";

const exec = promisify(execFile);

let env: QaEnv;
let run: QaRun;
let suiteDir = "";
let exported: GeneratedTest[] = [];
let inApp = new Map<string, TestRecord>();

interface PlainResult {
  error?: string;
  tests: { title: string; tags: string[]; status: "passed" | "failed" | "skipped" }[];
  mutationsBefore: number;
  mutationsAfter: number;
}
let plain: PlainResult | null = null;

beforeAll(async () => {
  env = await startQaEnv({ dataDirInRepo: true });
  run = await runQa(env, ["smoke", "form-validation", "export-suite", "run-suite"]);
  suiteDir = path.join(run.runDir, "suite");
  for (const id of ["smoke", "form-validation"]) {
    if (!run.hasResult(id)) continue;
    const data = run.result<SmokeData | FormValidationData>(id).data;
    exported.push(...data.tests);
    for (const r of data.records) inApp.set(r.id, r);
  }
});
afterAll(async () => {
  await env?.close();
  if (env?.dataDir) fs.rmSync(env.dataDir, { recursive: true, force: true });
});

/** Runs the exported suite with plain Playwright (its own config, JSON reporter), once. */
async function runPlain(): Promise<PlainResult> {
  if (plain) return plain;
  const out = path.join(env.dataDir, "plain-report.json");
  const before = env.site.mutations.length;
  const result: PlainResult = { tests: [], mutationsBefore: before, mutationsAfter: before };
  try {
    await exec(process.execPath, [path.join(REPO_ROOT, "node_modules", "@playwright", "test", "cli.js"), "test", "--config", path.join(suiteDir, "playwright.config.ts"), "--reporter=json"], {
      cwd: suiteDir,
      env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: out, NODE_PATH: path.join(REPO_ROOT, "node_modules"), CI: "1" },
      timeout: 300_000,
      maxBuffer: 64 * 1024 * 1024,
    }).catch((e) => {
      // a non-zero exit is expected when some tests fail (e.g. /qa/console smoke)
      if (!fs.existsSync(out)) throw new Error(`playwright exited with ${e.code}: ${String(e.stderr || e.stdout).slice(0, 2000)}`);
    });
    const report = JSON.parse(fs.readFileSync(out, "utf-8"));
    const walk = (suite: any, titles: string[]) => {
      for (const spec of suite.specs ?? []) {
        for (const t of spec.tests ?? []) {
          const last = t.results?.[t.results.length - 1];
          const s = last?.status ?? (t.status === "skipped" ? "skipped" : "failed");
          result.tests.push({
            title: [...titles, spec.title].join(" › "),
            tags: [...(spec.tags ?? []), ...(t.tags ?? []), ...((t.annotations ?? []) as { description?: string }[]).map((a) => a.description ?? "")],
            status: s === "passed" ? "passed" : s === "skipped" ? "skipped" : "failed",
          });
        }
      }
      for (const child of suite.suites ?? []) walk(child, [...titles, child.title]);
    };
    for (const s of report.suites ?? []) walk(s, [s.title]);
  } catch (e) {
    result.error = e instanceof Error ? e.message : String(e);
  }
  result.mutationsAfter = env.site.mutations.length;
  plain = result;
  return result;
}

const specFiles = () => listFiles(suiteDir).filter((f) => /\.(spec|test)\.[cm]?[jt]s$/.test(f));
const codeFiles = () => listFiles(suiteDir).filter((f) => /\.[cm]?[jt]s$/.test(f));
const read = (rel: string) => fs.readFileSync(path.join(suiteDir, rel), "utf-8");

describe("export-suite", () => {
  it("all actions succeed (read-only production run)", () => {
    expect(actionStatuses(run.state)).toMatchObject({
      discover: "succeeded",
      extract: "succeeded",
      smoke: "succeeded",
      "form-validation": "succeeded",
      "export-suite": "succeeded",
      "run-suite": "succeeded",
    });
    expect(run.state.safety.interactiveMode).toBe("read-only");
    // soft ordering: export-suite after the test actions, run-suite last
    const order = run.state.actions.map((a) => a.id);
    expect(order.indexOf("export-suite")).toBeGreaterThan(order.indexOf("form-validation"));
    expect(order.indexOf("export-suite")).toBeGreaterThan(order.indexOf("smoke"));
    expect(order[order.length - 1]).toBe("run-suite");
  });

  it("writes suite/playwright.config.ts, specs and suite/suite.zip, described by SuiteData", () => {
    const suite = run.result<SuiteData>("export-suite").data;
    expect(suite.dir).toBe("suite");
    expect(suite.zip).toBe("suite/suite.zip");
    expect(fs.existsSync(path.join(suiteDir, "playwright.config.ts"))).toBe(true);
    expect(fs.existsSync(path.join(run.runDir, suite.zip))).toBe(true);
    expect(specFiles().length).toBeGreaterThan(0);
    expect(suite.files.length).toBeGreaterThan(0);
    for (const f of suite.files) {
      expect(fs.existsSync(path.join(run.runDir, f.path)), f.path).toBe(true);
      expect(f.path.startsWith("suite/"), f.path).toBe(true);
    }
    expect(suite.files.reduce((a, f) => a + f.tests, 0)).toBe(suite.testCount);
    expect(suite.testCount).toBe(exported.length);
    expect(suite.sources).toEqual({
      smoke: run.result<SmokeData>("smoke").data.tests.length,
      "form-validation": run.result<FormValidationData>("form-validation").data.tests.length,
    });
  });

  it("the exported suite is self-contained (no imports from src/ or outside suite/)", () => {
    const allowedBare = new Set(["@playwright/test", "playwright", ...builtinModules]);
    const importRe = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s+['"]([^'"]+)['"]/gm;
    const problems: string[] = [];
    for (const file of codeFiles()) {
      const text = read(file);
      for (const m of text.matchAll(importRe)) {
        const spec = m[1] ?? m[2] ?? m[3] ?? m[4];
        if (spec.startsWith(".")) {
          const resolved = path.resolve(path.dirname(path.join(suiteDir, file)), spec);
          if (path.relative(suiteDir, resolved).startsWith("..")) problems.push(`${file}: ${spec} (outside suite/)`);
        } else if (!allowedBare.has(spec.replace(/^node:/, ""))) {
          problems.push(`${file}: ${spec}`);
        }
      }
      if (/["']@\/|\/src\/lib\//.test(text)) problems.push(`${file}: references src/`);
    }
    expect(problems).toEqual([]);
  });

  it("the read-only suite installs the request guard as a fixture", () => {
    const all = codeFiles().map(read).join("\n");
    expect(all).toMatch(/\.route\(/);
    expect(all).toMatch(/\.abort\(/);
    expect(all).toMatch(/GET/);
    expect(all).toMatch(/HEAD/);
    expect(all).toMatch(/OPTIONS/);
    expect(all).toMatch(/\.extend\s*[<(]/); // a Playwright fixture (test.extend)
  });

  it("suite.zip is a zip containing the config and every spec", () => {
    const zip = fs.readFileSync(path.join(suiteDir, "suite.zip"));
    expect(zip.subarray(0, 2).toString("latin1")).toBe("PK");
    expect(zip.includes(Buffer.from("playwright.config.ts"))).toBe(true);
    for (const spec of specFiles()) expect(zip.includes(Buffer.from(path.basename(spec))), spec).toBe(true);
  });

  it("every exported test embeds its GeneratedTest id (so results map back to records)", () => {
    const specs = specFiles().map(read).join("\n");
    for (const t of exported) expect(specs.includes(t.id), t.id).toBe(true);
  });
});

describe("run-suite", () => {
  it("records one result per exported test, with the in-app status for the same test id", () => {
    const rs = run.result<RunSuiteData>("run-suite").data;
    expect(rs.records.map((r) => r.id).sort()).toEqual(exported.map((t) => t.id).sort());
    const mismatches: string[] = [];
    for (const r of rs.records) {
      const app = inApp.get(r.id);
      if (app && app.status !== r.status) mismatches.push(`${r.id} "${r.title}": in-app ${app.status}, run-suite ${r.status}`);
    }
    expect(mismatches).toEqual([]);
    expect(inApp.size).toBeGreaterThan(0);
    const n = (s: string) => rs.records.filter((r) => r.status === s).length;
    expect(rs.stats).toMatchObject({ passed: n("passed"), failed: n("failed"), skipped: n("skipped") });
    expect(rs.stats.durationMs).toBeGreaterThan(0);
    // known failures: the /qa/console smoke test and the novalidate form's tests
    expect(n("failed")).toBeGreaterThan(0);
    expect(n("passed")).toBeGreaterThan(0);
  });

  it("writes its Playwright output under suite-results/", () => {
    expect(fs.existsSync(path.join(run.runDir, "suite-results"))).toBe(true);
  });
});

describe("plain Playwright", () => {
  it("runs the exported suite with npx playwright test; each test's status equals the in-app record", async () => {
    const r = await runPlain();
    expect(r.error).toBeUndefined();
    expect(r.tests.length).toBe(exported.length);
    const mismatches: string[] = [];
    for (const t of exported) {
      const matches = r.tests.filter((x) => x.title.includes(t.id) || x.tags.some((tag) => tag.includes(t.id)));
      if (matches.length !== 1) {
        mismatches.push(`${t.id} "${t.title}": ${matches.length} Playwright tests carry this id`);
        continue;
      }
      const app = inApp.get(t.id);
      if (app && app.status !== matches[0].status) mismatches.push(`${t.id} "${t.title}": in-app ${app.status}, Playwright ${matches[0].status}`);
    }
    expect(mismatches).toEqual([]);
  });

  it("running the exported form tests sends no mutating request to the fixture", async () => {
    const r = await runPlain();
    expect(r.error).toBeUndefined();
    expect(r.mutationsAfter - r.mutationsBefore).toBe(0);
    expect(env.site.mutations).toEqual([]); // nothing from the in-app run or run-suite either
    expect(env.site.dangerousHits.filter((h) => h !== "GET /qa/logout")).toEqual([]);
  });
});

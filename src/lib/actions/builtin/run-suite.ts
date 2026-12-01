// run-suite: runs the exported suite with plain Playwright (npx playwright test --config
// <runDir>/suite/playwright.config.ts) to prove it passes outside the app, then maps the JSON
// report back to test records. Output goes to <runDir>/suite-results/.
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import type { SuiteManifest } from "../../steps/compiler";
import { countRecords } from "../../steps/interpreter";
import { PwReport, recordsFromReport } from "../../suite/report";
import type { RunSuiteData } from "../results";
import type { ActionDefinition } from "../types";

export const SUITE_RESULTS_DIR = "suite-results";

export interface RunSuiteOptions {
  timeoutMinutes: number;
}

interface PlaywrightRun {
  code: number | null;
  output: string; // tail of stdout + stderr
}

/** Spawns Playwright from the project root (so @playwright/test resolves) and streams progress. */
export function runPlaywright(
  configPath: string,
  env: Record<string, string>,
  opts: { signal?: AbortSignal; timeoutMs: number; onLine?(line: string): void; cwd?: string }
): Promise<PlaywrightRun> {
  return new Promise((resolve, reject) => {
    const cwd = opts.cwd ?? process.cwd();
    // The suite usually lives under data/ inside the project; NODE_PATH covers suites stored
    // elsewhere (SE_DATA_DIR), so its imports of @playwright/test resolve to this install.
    const nodePath = [path.join(cwd, "node_modules"), process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
    const child = spawn("npx", ["playwright", "test", "--config", configPath], {
      cwd,
      env: { ...process.env, ...env, NODE_PATH: nodePath, FORCE_COLOR: "0", CI: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let buffered = "";
    const onData = (chunk: Buffer) => {
      const text = chunk.toString();
      output = (output + text).slice(-20_000);
      buffered += text;
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      for (const line of lines) opts.onLine?.(line);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    const kill = () => child.kill("SIGTERM");
    const timer = setTimeout(kill, opts.timeoutMs);
    opts.signal?.addEventListener("abort", kill, { once: true });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", kill);
      resolve({ code, output });
    });
  });
}

export const runSuiteAction: ActionDefinition<RunSuiteOptions, RunSuiteData> = {
  id: "run-suite",
  label: "Run exported suite",
  description:
    "Runs the exported Playwright suite with plain `npx playwright test`, exactly as CI would, to confirm it passes outside the app. Results, failure screenshots and traces stay in the run folder.",
  category: "Suite",
  kind: "site",
  risk: "passive",
  dependsOn: ["export-suite"],
  defaultOptions: { timeoutMinutes: 30 },
  parseOptions(raw) {
    const o = { ...this.defaultOptions, ...((raw as object) ?? {}) } as RunSuiteOptions;
    if (typeof o.timeoutMinutes !== "number" || o.timeoutMinutes < 1 || o.timeoutMinutes > 240) throw new Error("timeoutMinutes must be 1–240");
    return o;
  },

  async run(ctx, opts) {
    const suiteDir = path.join(ctx.runDir, "suite");
    const configPath = path.join(suiteDir, "playwright.config.ts");
    const manifest: SuiteManifest | undefined = fs.existsSync(path.join(suiteDir, "manifest.json"))
      ? JSON.parse(fs.readFileSync(path.join(suiteDir, "manifest.json"), "utf-8"))
      : undefined;
    if (!fs.existsSync(configPath) || !manifest) throw new Error("No exported suite in this run — export-suite must run first");
    if (manifest.tests.length === 0) {
      ctx.log("warn", "The exported suite has no tests");
      return { records: [], stats: { passed: 0, failed: 0, skipped: 0, durationMs: 0 } };
    }

    const resultsDir = path.join(ctx.runDir, SUITE_RESULTS_DIR);
    const reportPath = path.join(resultsDir, "report.json");
    fs.rmSync(resultsDir, { recursive: true, force: true });
    fs.mkdirSync(resultsDir, { recursive: true });

    const total = manifest.tests.length;
    let done = 0;
    ctx.progress(0, total, "Starting Playwright");
    const started = Date.now();
    const result = await runPlaywright(
      configPath,
      {
        SE_RESULTS_FILE: reportPath,
        SE_OUTPUT_DIR: path.join(resultsDir, "artifacts"),
        SE_HEADED: ctx.settings.headless ? "" : "1",
      },
      {
        signal: ctx.signal,
        timeoutMs: opts.timeoutMinutes * 60_000,
        onLine: (line) => {
          // list reporter: "  ✓  3 [chromium] › tests/smoke/qa.spec.ts:5:3 › … (1.2s)"
          if (/^\s*(✓|✘|-|ok|x)\s+\d+\s/.test(line)) ctx.progress(++done, total, line.trim().slice(0, 160));
        },
      }
    );
    if (ctx.signal.aborted) throw new Error("Run cancelled");
    fs.writeFileSync(path.join(resultsDir, "output.txt"), result.output);

    if (!fs.existsSync(reportPath)) {
      throw new Error(`Playwright produced no report (exit code ${result.code}): ${result.output.trim().split("\n").slice(-5).join(" | ")}`);
    }
    const report: PwReport = JSON.parse(fs.readFileSync(reportPath, "utf-8"));
    if (report.errors?.length) {
      const messages = report.errors.map((e) => (e.message ?? String(e)).replace(/\x1b\[[0-9;]*m/g, "").split("\n")[0]);
      throw new Error(`Playwright could not load the suite: ${messages.slice(0, 3).join(" | ")}`);
    }

    const records = recordsFromReport(report, manifest, ctx.runDir);
    for (const r of records) ctx.event("test_result", r);
    const counts = countRecords(records);
    ctx.progress(total, total, `${counts.passed} passed, ${counts.failed} failed, ${counts.skipped} skipped`);
    return { records, stats: { ...counts, durationMs: Math.round(report.stats?.duration ?? Date.now() - started) } };
  },

  summarize: (d) => {
    const total = d.records.length;
    return {
      score: total ? Math.round((d.stats.passed / total) * 100) : undefined,
      metrics: [
        { label: "Passed", value: d.stats.passed, tone: "good" },
        { label: "Failed", value: d.stats.failed, tone: d.stats.failed ? "bad" : "good" },
        { label: "Skipped", value: d.stats.skipped },
        { label: "Duration", value: `${(d.stats.durationMs / 1000).toFixed(1)} s` },
      ],
      tests: { passed: d.stats.passed, failed: d.stats.failed, skipped: d.stats.skipped },
    };
  },
};

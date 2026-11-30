import { NextRequest, NextResponse } from "next/server";
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs";
import path from "path";
import { TestPlan, TestResult } from "@/lib/types";
import { isValidRunId, resolveInside, runDir as runDirFor } from "@/lib/runs/paths";

const execFileAsync = promisify(execFile);

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*m/g, "");
}

type PlanMeta = {
  pageId: string;
  pageUrl: string;
  componentName: string;
  priority: "high" | "medium" | "low";
  type: "functional" | "visual";
};

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const runId: string | undefined = body.runId;
  const watch: boolean = !!body.watch;
  if (!isValidRunId(runId)) return NextResponse.json({ error: "Missing or invalid runId" }, { status: 400 });

  // Everything for this run stays in its own folder: specs, JSON report, failure artifacts.
  const runDir = runDirFor(runId);
  const testDir = path.join(runDir, "generated-tests");
  const reportPath = path.join(runDir, "test-report.json");
  const outputDir = path.join(runDir, "test-results");
  if (!fs.existsSync(testDir)) {
    return NextResponse.json({ error: "No generated tests for this run — generate them first" }, { status: 404 });
  }
  fs.rmSync(reportPath, { force: true });
  fs.rmSync(outputDir, { recursive: true, force: true });

  try {
    await execFileAsync("npx", ["playwright", "test"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        SE_TEST_DIR: testDir,
        SE_RESULTS_FILE: reportPath,
        SE_OUTPUT_DIR: outputDir,
        SE_HEADED: watch ? "1" : "",
      },
    });
  } catch {
    // playwright exits non-zero on test failures; that's fine, we read the JSON report either way
  }

  if (!fs.existsSync(reportPath)) {
    return NextResponse.json({ error: "No test report produced" }, { status: 500 });
  }

  const report = JSON.parse(fs.readFileSync(reportPath, "utf-8"));

  if (report.errors?.length) {
    const messages = report.errors.map((e: any) => e.message ?? String(e));
    return NextResponse.json({ error: "Playwright failed to load test files", details: messages }, { status: 500 });
  }

  // Correlate back to the run's reviewed plan via the @<tc.id> tag embedded in each
  // generated test (see testGenerator.ts), so results carry full page/component/priority
  // context instead of a bare pass/fail title.
  const planById = new Map<string, PlanMeta>();
  {
    const planPath = path.join(runDir, "test-plan.json");
    if (fs.existsSync(planPath)) {
      const plan: TestPlan = JSON.parse(fs.readFileSync(planPath, "utf-8"));
      for (const page of plan.pages) {
        for (const component of page.components) {
          for (const tc of component.testCases) {
            planById.set(tc.id, {
              pageId: page.pageId,
              pageUrl: page.url,
              componentName: component.name,
              priority: tc.priority,
              type: tc.type,
            });
          }
        }
      }
    }
  }

  // Every generated test file wraps its cases in test.describe(pageId, ...), so the JSON
  // reporter nests specs one level below the file-level suite — must walk suite.suites
  // recursively, not just top-level suite.specs.
  function collectResults(suite: any): TestResult[] {
    const own: TestResult[] = (suite.specs ?? []).map((spec: any): TestResult => {
      // Playwright's JSON reporter strips the leading "@" from tags, so the reported
      // value is already the bare tc.id we tagged the test with.
      const tagId: string | undefined = spec.tags?.[0];
      const meta = tagId ? planById.get(tagId) : undefined;
      const test = spec.tests?.[0];
      const results = test?.results ?? [];
      const last = results[results.length - 1];
      const screenshotAttachment = (last?.attachments ?? []).find((a: any) => a.name === "screenshot");

      return {
        id: tagId ?? spec.title,
        pageId: meta?.pageId ?? suite.file,
        pageUrl: meta?.pageUrl ?? "",
        componentName: meta?.componentName ?? "Unknown",
        description: spec.title,
        type: meta?.type ?? "functional",
        priority: meta?.priority ?? "medium",
        status: last?.status ?? (spec.ok ? "passed" : "failed"),
        duration: last?.duration ?? 0,
        errorMessage: last?.error?.message ? stripAnsi(last.error.message) : undefined,
        // Served via /api/runs/<runId>/files/<path>, so only paths inside the run folder are kept.
        screenshotPath:
          screenshotAttachment?.path && resolveInside(runDir, path.relative(runDir, screenshotAttachment.path))
            ? path.relative(runDir, screenshotAttachment.path).split(path.sep).join("/")
            : undefined,
        steps: (last?.steps ?? []).map((s: any) => ({
          title: s.title,
          status: s.error ? "failed" : "passed",
          errorMessage: s.error?.message ? stripAnsi(s.error.message) : undefined,
        })),
      };
    });
    const nested: TestResult[] = (suite.suites ?? []).flatMap(collectResults);
    return [...own, ...nested];
  }

  const results: TestResult[] = (report.suites ?? []).flatMap(collectResults);

  return NextResponse.json({ results, raw: report.stats });
}

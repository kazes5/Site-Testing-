import { NextResponse } from "next/server";
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs";
import path from "path";

const execFileAsync = promisify(execFile);

export async function POST() {
  try {
    await execFileAsync("npx", ["playwright", "test"], { cwd: process.cwd() });
  } catch {
    // playwright exits non-zero on test failures; that's fine, we read the JSON report either way
  }

  const reportPath = path.join(process.cwd(), "data", "last-run-results.json");
  if (!fs.existsSync(reportPath)) {
    return NextResponse.json({ error: "No test report produced" }, { status: 500 });
  }

  const report = JSON.parse(fs.readFileSync(reportPath, "utf-8"));

  if (report.errors?.length) {
    const messages = report.errors.map((e: any) => e.message ?? String(e));
    return NextResponse.json({ error: "Playwright failed to load test files", details: messages }, { status: 500 });
  }

  // Every generated test file wraps its cases in test.describe(pageId, ...), so the JSON
  // reporter nests specs one level below the file-level suite (file suite -> describe suite
  // -> specs), never directly on it. Must walk suite.suites recursively, not just top-level
  // suite.specs, or every result is silently dropped despite tests actually having run.
  function collectResults(suite: any): { title: string; file: string; status: string }[] {
    const own = (suite.specs ?? []).map((spec: any) => ({
      title: spec.title,
      file: suite.file,
      status: spec.ok ? "passed" : "failed",
    }));
    const nested = (suite.suites ?? []).flatMap(collectResults);
    return [...own, ...nested];
  }

  const results = (report.suites ?? []).flatMap(collectResults);

  return NextResponse.json({ results, raw: report.stats });
}

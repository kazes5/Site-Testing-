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

  const results = (report.suites ?? []).flatMap((suite: any) =>
    (suite.specs ?? []).map((spec: any) => ({
      title: spec.title,
      file: suite.file,
      status: spec.ok ? "passed" : "failed",
    }))
  );

  return NextResponse.json({ results, raw: report.stats });
}

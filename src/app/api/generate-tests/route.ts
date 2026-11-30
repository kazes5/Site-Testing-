import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { generateAllTests } from "@/lib/testGenerator";
import { Sitemap, TestPlan } from "@/lib/types";
import { isValidRunId, runDir as runDirFor } from "@/lib/runs/paths";

export async function POST(req: NextRequest) {
  const { runId, plan } = (await req.json()) as { runId: string; plan: TestPlan };
  if (!runId || !plan) return NextResponse.json({ error: "Missing runId or plan" }, { status: 400 });
  if (!isValidRunId(runId)) return NextResponse.json({ error: "Invalid runId" }, { status: 400 });

  const runDir = runDirFor(runId);
  const sitemapPath = path.join(runDir, "sitemap.json");
  if (!fs.existsSync(sitemapPath)) {
    return NextResponse.json({ error: "sitemap.json not found for run" }, { status: 404 });
  }
  const sitemap: Sitemap = JSON.parse(fs.readFileSync(sitemapPath, "utf-8"));

  // Persist the user's reviewed/edited plan (with included flags) back to disk.
  fs.writeFileSync(path.join(runDir, "test-plan.json"), JSON.stringify(plan, null, 2));

  // Specs live inside the run's own folder, so one run's tests can never be executed
  // alongside another's. Only this run's folder is cleared before regenerating.
  const outDir = path.join(runDir, "generated-tests");
  fs.rmSync(outDir, { recursive: true, force: true });
  const written = generateAllTests(plan, sitemap, outDir);

  return NextResponse.json({ files: written.map((w) => ({ ...w, filePath: path.relative(process.cwd(), w.filePath) })) });
}

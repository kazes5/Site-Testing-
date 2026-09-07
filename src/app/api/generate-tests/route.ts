import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { generateAllTests } from "@/lib/testGenerator";
import { Sitemap, TestPlan } from "@/lib/types";

export async function POST(req: NextRequest) {
  const { runId, plan } = (await req.json()) as { runId: string; plan: TestPlan };
  if (!runId || !plan) return NextResponse.json({ error: "Missing runId or plan" }, { status: 400 });

  const runDir = path.join(process.cwd(), "data", "runs", runId);
  const sitemapPath = path.join(runDir, "sitemap.json");
  if (!fs.existsSync(sitemapPath)) {
    return NextResponse.json({ error: "sitemap.json not found for run" }, { status: 404 });
  }
  const sitemap: Sitemap = JSON.parse(fs.readFileSync(sitemapPath, "utf-8"));

  // Persist the user's reviewed/edited plan (with included flags) back to disk.
  fs.writeFileSync(path.join(runDir, "test-plan.json"), JSON.stringify(plan, null, 2));

  const outDir = path.join(process.cwd(), "generated-tests");
  const written = generateAllTests(plan, sitemap, outDir);

  return NextResponse.json({ files: written.map((w) => ({ ...w, filePath: path.relative(process.cwd(), w.filePath) })) });
}

import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { analyzeSitemap } from "@/lib/analyzer";
import { Sitemap } from "@/lib/types";

export async function POST(req: NextRequest) {
  const { runId } = await req.json();
  if (!runId) return NextResponse.json({ error: "Missing runId" }, { status: 400 });

  const runDir = path.join(process.cwd(), "data", "runs", runId);
  const sitemapPath = path.join(runDir, "sitemap.json");
  if (!fs.existsSync(sitemapPath)) {
    return NextResponse.json({ error: "sitemap.json not found for run" }, { status: 404 });
  }

  const sitemap: Sitemap = JSON.parse(fs.readFileSync(sitemapPath, "utf-8"));
  const plan = await analyzeSitemap(sitemap, runDir);
  return NextResponse.json(plan);
}

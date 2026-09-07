import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";

export async function GET(req: NextRequest) {
  const filePath = req.nextUrl.searchParams.get("path");
  if (!filePath) return NextResponse.json({ error: "Missing path" }, { status: 400 });

  // Crawl screenshots live under data/runs/; Playwright's own failure screenshots
  // (screenshot: "only-on-failure" in playwright.config.ts) live under test-results/.
  // Only ever serve files inside one of these two roots — no arbitrary filesystem reads.
  const allowedRoots = [path.join(process.cwd(), "data", "runs"), path.join(process.cwd(), "test-results")];
  const resolved = path.resolve(filePath);

  if (!allowedRoots.some((root) => resolved.startsWith(root))) {
    return NextResponse.json({ error: "Invalid path" }, { status: 403 });
  }
  if (!fs.existsSync(resolved)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const buffer = fs.readFileSync(resolved);
  return new NextResponse(buffer, { headers: { "Content-Type": "image/png" } });
}

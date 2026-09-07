import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";

export async function GET(req: NextRequest) {
  const filePath = req.nextUrl.searchParams.get("path");
  if (!filePath) return NextResponse.json({ error: "Missing path" }, { status: 400 });

  const runsRoot = path.join(process.cwd(), "data", "runs");
  const resolved = path.resolve(filePath);

  // Only ever serve files that live inside data/runs — no arbitrary filesystem reads.
  if (!resolved.startsWith(runsRoot)) {
    return NextResponse.json({ error: "Invalid path" }, { status: 403 });
  }
  if (!fs.existsSync(resolved)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const buffer = fs.readFileSync(resolved);
  return new NextResponse(buffer, { headers: { "Content-Type": "image/png" } });
}

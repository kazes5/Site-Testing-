import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { isValidRunId, resolveInside, runDir } from "@/lib/runs/paths";

export const dynamic = "force-dynamic";

const CONTENT_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".ndjson": "application/x-ndjson",
  ".html": "text/html; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".ts": "text/plain; charset=utf-8",
  ".mmd": "text/plain; charset=utf-8",
  ".dot": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
};

/**
 * Serves a file from inside one run's folder (screenshots, failure artifacts, exports).
 * Replaces v1's /api/screenshot?path=<absolute path>: the path is now always relative to
 * the run folder, checked with path.relative (not a string prefix) and again after
 * resolving symlinks, so nothing outside data/runs/<runId>/ can be read.
 */
export async function GET(_req: NextRequest, { params }: { params: { runId: string; path: string[] } }) {
  if (!isValidRunId(params.runId)) return NextResponse.json({ error: "Invalid run id" }, { status: 400 });
  const root = runDir(params.runId);
  if (!fs.existsSync(root)) return NextResponse.json({ error: "Run not found" }, { status: 404 });

  const rel = (params.path ?? []).join("/");
  const resolved = resolveInside(root, rel);
  if (!resolved) return NextResponse.json({ error: "Invalid path" }, { status: 403 });
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const realRoot = fs.realpathSync(root);
  if (!resolveInside(realRoot, path.relative(realRoot, fs.realpathSync(resolved)))) {
    return NextResponse.json({ error: "Invalid path" }, { status: 403 });
  }

  const ext = path.extname(resolved).toLowerCase();
  const type = CONTENT_TYPES[ext] ?? "application/octet-stream";
  return new NextResponse(fs.readFileSync(resolved), {
    headers: {
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
      // Captured content (SVGs, HTML from tested sites) must never run script in our origin.
      "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
      ...(type === "application/octet-stream" ? { "Content-Disposition": `attachment; filename="${path.basename(resolved)}"` } : {}),
    },
  });
}

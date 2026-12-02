import crypto from "crypto";
import fs from "fs";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getRunManager } from "@/lib/runs";
import { badRequest, invalidRunId } from "@/lib/runs/http";
import { runDir } from "@/lib/runs/paths";
import type { RunState } from "@/lib/runs/types";
import { generateReport } from "@/lib/report";
import { CONTENT_TYPES, downloadName, EDITIONS, getRenderedReport, REPORT_FORMATS } from "@/lib/report/render/cache";
import { REPORT_CSP } from "@/lib/report/render/html";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: { runId: string } };

const FINISHED: RunState["status"][] = ["completed", "completed_with_errors", "failed", "cancelled", "interrupted"];

const querySchema = z.object({
  format: z.enum(REPORT_FORMATS as [string, ...string[]]).default("json"),
  edition: z.enum(EDITIONS as [string, ...string[]]).default("client"),
  download: z.enum(["0", "1"]).default("0"),
});

/** 404 for an unknown run, 409 while it is still going; otherwise the run folder. */
function finishedRun(runId: string): { dir: string } | NextResponse {
  const bad = invalidRunId(runId);
  if (bad) return bad;
  const state = getRunManager().getRun(runId);
  if (!state || !fs.existsSync(runDir(runId))) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  if (!FINISHED.includes(state.status)) {
    return NextResponse.json({ error: `The run is ${state.status}; the report is available once it has finished`, status: state.status }, { status: 409 });
  }
  return { dir: runDir(runId) };
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * The report: ?format=json|html|pdf|csv-findings|csv-tests (default json)
 * &edition=client|technical (html/pdf; default client) &download=1 for an attachment.
 * Builds report.json when missing; renders are cached in the run's report/ folder.
 */
export async function GET(req: NextRequest, { params }: Ctx) {
  const run = finishedRun(params.runId);
  if (run instanceof NextResponse) return run;

  const q = querySchema.safeParse({
    format: req.nextUrl.searchParams.get("format") ?? undefined,
    edition: req.nextUrl.searchParams.get("edition") ?? undefined,
    download: req.nextUrl.searchParams.get("download") ?? undefined,
  });
  if (!q.success) {
    return badRequest(q.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  }
  const format = q.data.format as (typeof REPORT_FORMATS)[number];
  const edition = q.data.edition as (typeof EDITIONS)[number];

  let rendered;
  try {
    rendered = await getRenderedReport(run.dir, format, edition);
  } catch (err) {
    return NextResponse.json({ error: `The report could not be generated: ${message(err)}` }, { status: 500 });
  }

  const etag = `"${crypto.createHash("sha1").update(`${rendered.model.generatedAt}|${format}|${edition}`).digest("hex").slice(0, 20)}"`;
  const headers: Record<string, string> = {
    "Content-Type": CONTENT_TYPES[format],
    "Cache-Control": "no-cache",
    ETag: etag,
    "X-Report-Cache": rendered.cache,
    "X-Report-Generated-At": rendered.model.generatedAt,
    "X-Content-Type-Options": "nosniff",
  };
  const name = downloadName(rendered.model, format, edition);
  if (q.data.download === "1") headers["Content-Disposition"] = `attachment; filename="${name}"`;
  else if (format === "html" || format === "pdf") headers["Content-Disposition"] = `inline; filename="${name}"`;
  // Exported HTML holds content from the tested site: never let it run anything in our origin.
  if (format === "html") headers["Content-Security-Policy"] = `${REPORT_CSP}; sandbox`;

  if (req.headers.get("if-none-match") === etag) return new NextResponse(null, { status: 304, headers });
  return new NextResponse(new Uint8Array(rendered.body), { headers });
}

/** Rebuilds report.json (and the site-map image) and clears cached renders: { generatedAt }. */
export async function POST(_req: NextRequest, { params }: Ctx) {
  const run = finishedRun(params.runId);
  if (run instanceof NextResponse) return run;
  const log = getRunManager().eventLog(params.runId);
  try {
    const model = await generateReport(run.dir);
    log.append({ type: "report_ready", generatedAt: model.generatedAt });
    return NextResponse.json({ generatedAt: model.generatedAt });
  } catch (err) {
    log.append({ type: "report_ready", generatedAt: new Date().toISOString(), error: message(err) });
    return NextResponse.json({ error: `The report could not be generated: ${message(err)}` }, { status: 500 });
  }
}

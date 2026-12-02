import fs from "fs";
import { NextRequest, NextResponse } from "next/server";
import { getRunManager } from "@/lib/runs";
import { badRequest, invalidRunId } from "@/lib/runs/http";
import { runDir } from "@/lib/runs/paths";
import type { RunState } from "@/lib/runs/types";
import { generateReport } from "@/lib/report";
import { LOGO_MAX_BYTES, parseBranding, readBranding, writeBranding } from "@/lib/report/render/branding";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: { runId: string } };

const FINISHED: RunState["status"][] = ["completed", "completed_with_errors", "failed", "cancelled", "interrupted"];
// A valid body is at most ~280 kB (a 200 kB logo is ~273 kB as base64, plus the text). Bodies
// up to 1 MB are parsed so an oversized logo gets the field's 400 message; beyond that, 413.
const MAX_BODY_BYTES = 1024 * 1024;

function findRun(runId: string): RunState | NextResponse {
  const bad = invalidRunId(runId);
  if (bad) return bad;
  const state = getRunManager().getRun(runId);
  if (!state || !fs.existsSync(runDir(runId))) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  return state;
}

/**
 * The saved ReportBranding object itself; {} when none is saved (200, so "no branding" is
 * never confused with the 404 for an unknown run).
 */
export async function GET(_req: NextRequest, { params }: Ctx) {
  const state = findRun(params.runId);
  if (state instanceof NextResponse) return state;
  return NextResponse.json(readBranding(runDir(params.runId)) ?? {});
}

/**
 * Body: ReportBranding ({ clientName?, preparedBy?, intro?, logoDataUrl? }; empty or null
 * clears a field). Saves report/branding.json and, when the run has finished, regenerates
 * the report. → { branding, generatedAt } (generatedAt null while the run is still going;
 * the report built at the end of the run picks the branding up), or 400 { error, errors[] }.
 */
export async function PUT(req: NextRequest, { params }: Ctx) {
  const state = findRun(params.runId);
  if (state instanceof NextResponse) return state;

  const raw = await req.text();
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) {
    return badRequest([`The request is too large (the logo may be at most ${LOGO_MAX_BYTES / 1024} kB)`], 413);
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return badRequest(["The body must be JSON"]);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return badRequest(["The body must be a JSON object"]);
  const parsed = parseBranding(body);
  if (!parsed.ok) return badRequest(parsed.errors);

  const dir = runDir(params.runId);
  writeBranding(dir, parsed.branding);
  if (!FINISHED.includes(state.status)) return NextResponse.json({ branding: parsed.branding, generatedAt: null });

  const log = getRunManager().eventLog(params.runId);
  try {
    const model = await generateReport(dir);
    log.append({ type: "report_ready", generatedAt: model.generatedAt });
    return NextResponse.json({ branding: parsed.branding, generatedAt: model.generatedAt });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.append({ type: "report_ready", generatedAt: new Date().toISOString(), error: message });
    return NextResponse.json({ branding: parsed.branding, generatedAt: null, error: `Branding saved, but the report could not be regenerated: ${message}` });
  }
}

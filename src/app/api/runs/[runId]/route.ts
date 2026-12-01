import { NextRequest, NextResponse } from "next/server";
import { getRunManager } from "@/lib/runs";
import { errorResponse, invalidRunId } from "@/lib/runs/http";

export const dynamic = "force-dynamic";

type Ctx = { params: { runId: string } };

export async function GET(_req: NextRequest, { params }: Ctx) {
  const bad = invalidRunId(params.runId);
  if (bad) return bad;
  const run = getRunManager().getRun(params.runId);
  return run ? NextResponse.json({ run }) : NextResponse.json({ error: "Run not found" }, { status: 404 });
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const bad = invalidRunId(params.runId);
  if (bad) return bad;
  try {
    const deleted = getRunManager().deleteRun(params.runId);
    return deleted ? NextResponse.json({ deleted: true }) : NextResponse.json({ error: "Run not found" }, { status: 404 });
  } catch (err) {
    return errorResponse(err);
  }
}

import { NextRequest, NextResponse } from "next/server";
import { getRunManager } from "@/lib/runs";
import { invalidRunId } from "@/lib/runs/http";

export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest, { params }: { params: { runId: string } }) {
  const bad = invalidRunId(params.runId);
  if (bad) return bad;
  const cancelled = getRunManager().cancel(params.runId);
  return cancelled
    ? NextResponse.json({ cancelled: true })
    : NextResponse.json({ error: "Run is not queued or running" }, { status: 409 });
}

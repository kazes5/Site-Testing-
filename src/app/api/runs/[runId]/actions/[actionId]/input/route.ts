import { NextRequest, NextResponse } from "next/server";
import { getRunManager } from "@/lib/runs";
import { invalidRunId } from "@/lib/runs/http";

export const dynamic = "force-dynamic";

/** Resumes a gate action (e.g. "Review test plan") with the user's input. */
export async function POST(req: NextRequest, { params }: { params: { runId: string; actionId: string } }) {
  const bad = invalidRunId(params.runId);
  if (bad) return bad;
  const body = await req.json().catch(() => ({}));
  const accepted = getRunManager().submitInput(params.runId, params.actionId, body?.input ?? null);
  return accepted
    ? NextResponse.json({ accepted: true })
    : NextResponse.json({ error: "That action is not waiting for input" }, { status: 409 });
}

import { NextRequest, NextResponse } from "next/server";
import { getRunManager } from "@/lib/runs";
import { errorResponse, invalidRunId } from "@/lib/runs/http";

export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest, { params }: { params: { runId: string } }) {
  const bad = invalidRunId(params.runId);
  if (bad) return bad;
  try {
    return NextResponse.json({ run: getRunManager().resume(params.runId) });
  } catch (err) {
    return errorResponse(err);
  }
}

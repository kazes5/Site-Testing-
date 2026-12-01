import { NextRequest, NextResponse } from "next/server";
import { getRunManager } from "@/lib/runs";
import { errorResponse } from "@/lib/runs/http";
import type { RunState } from "@/lib/runs/types";

export const dynamic = "force-dynamic";

function listItem(s: RunState) {
  const discover = s.actions.find((a) => a.id === "discover");
  return {
    runId: s.runId,
    url: s.url,
    host: s.safety.host,
    status: s.status,
    createdAt: s.createdAt,
    startedAt: s.startedAt,
    finishedAt: s.finishedAt,
    actions: s.actions.map((a) => ({ id: a.id, label: a.label, status: a.status })),
    pages: discover?.summary?.metrics.find((m) => m.label === "Pages mapped")?.value ?? discover?.progress?.done ?? null,
  };
}

export async function GET() {
  return NextResponse.json({ runs: getRunManager().listRuns().map(listItem) });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid JSON body", errors: ["Invalid JSON body"] }, { status: 400 });
  try {
    const state = getRunManager().createRun(body);
    return NextResponse.json({ runId: state.runId, run: state }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}

import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { invalidRunId } from "@/lib/runs/http";
import { runDir } from "@/lib/runs/paths";

export const dynamic = "force-dynamic";

/** An action's result.json: { summary, findings, data }. */
export async function GET(_req: NextRequest, { params }: { params: { runId: string; actionId: string } }) {
  const bad = invalidRunId(params.runId);
  if (bad) return bad;
  if (!/^[a-z0-9-]{1,64}$/.test(params.actionId)) return NextResponse.json({ error: "Invalid action id" }, { status: 400 });
  const file = path.join(runDir(params.runId), "actions", params.actionId, "result.json");
  if (!fs.existsSync(file)) return NextResponse.json({ error: "No result yet" }, { status: 404 });
  return new NextResponse(fs.readFileSync(file), { headers: { "Content-Type": "application/json" } });
}

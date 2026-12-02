import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { isValidHost, listFlows, saveFlow } from "@/lib/flows/store";
import { badRequest } from "@/lib/runs/http";

export const dynamic = "force-dynamic";

/** GET /api/flows?host=<host> → { flows: SavedFlow[] } */
export async function GET(req: NextRequest) {
  const host = req.nextUrl.searchParams.get("host") ?? "";
  if (!isValidHost(host)) return badRequest(["host: required (a hostname, optionally with :port)"]);
  return NextResponse.json({ flows: listFlows(host) });
}

/** POST /api/flows { name, host, startUrl, steps } → SavedFlow, or 400 { error, errors[] }. */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => undefined);
  if (!body || typeof body !== "object" || Array.isArray(body)) return badRequest(["The request body must be a JSON object with name, host, startUrl and steps"]);
  try {
    return NextResponse.json(saveFlow(body));
  } catch (err) {
    if (err instanceof ZodError) return badRequest(err.issues.map((i) => `${i.path.join(".") || "flow"}: ${i.message}`));
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

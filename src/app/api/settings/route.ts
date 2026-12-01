import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { badRequest } from "@/lib/runs/http";
import { AppSettings, loadSettings, saveSettings } from "@/lib/safety/settings";

export const dynamic = "force-dynamic";

function zodErrors(err: ZodError): string[] {
  return err.issues.map((i) => `${i.path.join(".") || "settings"}: ${i.message}`);
}

/** GET /api/settings → AppSettings (host labels, extra deny/allow terms). */
export async function GET() {
  try {
    return NextResponse.json(loadSettings());
  } catch (err) {
    if (err instanceof ZodError) return badRequest(["data/settings.json is invalid", ...zodErrors(err)], 500);
    if (err instanceof SyntaxError) return badRequest([`data/settings.json is not valid JSON: ${err.message}`], 500);
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

/** PUT /api/settings with a full AppSettings body → the saved settings, or 400 { error, errors[] }. */
export async function PUT(req: NextRequest) {
  const body = await req.json().catch(() => undefined);
  if (body === undefined || body === null || typeof body !== "object" || Array.isArray(body)) {
    return badRequest(["The request body must be a JSON object with hostLabels, denylistExtra and allowlistExtra"]);
  }
  const missing = ["hostLabels", "denylistExtra", "allowlistExtra"].filter((k) => !(k in body));
  if (missing.length) return badRequest(missing.map((k) => `${k}: Required`));
  try {
    return NextResponse.json(saveSettings(body as AppSettings));
  } catch (err) {
    if (err instanceof ZodError) return badRequest(zodErrors(err));
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

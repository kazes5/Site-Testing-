import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, importProfile, readJsonObject } from "@/lib/auth/api";
import { badRequest } from "@/lib/runs/http";

export const dynamic = "force-dynamic";

/** POST /api/auth-profiles/import { name, storageState? | cookies?, check? } → AuthProfileMeta, or 400 { error, errors[] }. */
export async function POST(req: NextRequest) {
  const body = await readJsonObject(req);
  if (!body) return badRequest(["The request body must be a JSON object with name and storageState or cookies"]);
  try {
    return NextResponse.json(await importProfile(body));
  } catch (err) {
    return authErrorResponse(err);
  }
}

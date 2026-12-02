import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, readJsonObject } from "@/lib/auth/api";
import { recordProfile } from "@/lib/auth/record";
import { isValidProfileName } from "@/lib/auth/store";
import { badRequest } from "@/lib/runs/http";

export const dynamic = "force-dynamic";
export const maxDuration = 900; // the request stays open until the user closes the browser window

/**
 * POST /api/auth-profiles/record { name, loginUrl } → AuthProfileMeta once the user has logged
 * in and closed the window (a visible browser opens on the machine running the app).
 */
export async function POST(req: NextRequest) {
  const body = await readJsonObject(req);
  if (!body) return badRequest(["The request body must be a JSON object with name and loginUrl"]);
  const errors: string[] = [];
  if (!isValidProfileName(body.name)) errors.push("name: use 1–40 lowercase letters, digits or dashes (starting with a letter or digit)");
  if (typeof body.loginUrl !== "string" || !body.loginUrl) errors.push("loginUrl: required");
  if (errors.length) return badRequest(errors);
  try {
    return NextResponse.json(await recordProfile(body.name as string, body.loginUrl as string));
  } catch (err) {
    return authErrorResponse(err);
  }
}

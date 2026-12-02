// Shared request handling for the auth-profile API routes (kept out of the route files so the
// validation is easy to unit-test). Responses carry metadata only, never cookie values.
import { NextResponse } from "next/server";
import { badRequest } from "../runs/http";
import { checkSession } from "./record";
import { AuthProfileError, isValidProfileName, parseImport, saveProfile } from "./store";
import type { AuthProfileMeta } from "./types";

export function isAuthProfileError(err: unknown): err is AuthProfileError {
  return !!err && typeof err === "object" && (err as Error).name === "AuthProfileError" && Array.isArray((err as AuthProfileError).errors);
}

export function authErrorResponse(err: unknown) {
  if (isAuthProfileError(err)) return badRequest(err.errors);
  return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
}

export async function readJsonObject(req: Request): Promise<Record<string, unknown> | null> {
  const body = await req.json().catch(() => undefined);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

export function parseCheck(raw: unknown): AuthProfileMeta["check"] {
  if (raw === undefined || raw === null) return undefined;
  const c = raw as Record<string, unknown>;
  const errors: string[] = [];
  if (typeof c !== "object" || typeof c.url !== "string") errors.push("check.url: required (an http(s) URL)");
  else {
    try {
      if (!/^https?:$/.test(new URL(c.url).protocol)) errors.push("check.url: must be an http(s) URL");
    } catch {
      errors.push("check.url: not a valid URL");
    }
  }
  if (c && c.loggedOutUrlContains !== undefined && typeof c.loggedOutUrlContains !== "string") errors.push("check.loggedOutUrlContains: must be a string");
  if (errors.length) throw new AuthProfileError(errors);
  return { url: c.url as string, ...(typeof c.loggedOutUrlContains === "string" && c.loggedOutUrlContains ? { loggedOutUrlContains: c.loggedOutUrlContains } : {}) };
}

/** POST /api/auth-profiles/import body → saved metadata. Throws AuthProfileError (→ 400). */
export async function importProfile(body: Record<string, unknown>): Promise<AuthProfileMeta> {
  const errors: string[] = [];
  if (!isValidProfileName(body.name)) errors.push("name: use 1–40 lowercase letters, digits or dashes (starting with a letter or digit)");
  let state;
  try {
    state = parseImport({ storageState: body.storageState, cookies: body.cookies });
  } catch (err) {
    if (!isAuthProfileError(err)) throw err;
    errors.push(...err.errors);
  }
  let check: AuthProfileMeta["check"];
  try {
    check = parseCheck(body.check);
  } catch (err) {
    if (!isAuthProfileError(err)) throw err;
    errors.push(...err.errors);
  }
  if (errors.length || !state) throw new AuthProfileError(errors);
  if (check) {
    const verdict = await checkSession(state, check);
    if (!verdict.ok) throw new AuthProfileError([`The session does not look logged in: ${verdict.reason}`]);
  }
  return saveProfile(body.name as string, state, "imported", check);
}

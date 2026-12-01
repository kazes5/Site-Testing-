import { NextResponse } from "next/server";
import { isValidRunId } from "./paths";
import { isRunRequestError } from "./runManager";

export function badRequest(errors: string[], status = 400) {
  return NextResponse.json({ error: errors[0], errors }, { status });
}

export function invalidRunId(runId: unknown) {
  return isValidRunId(runId) ? null : badRequest(["Invalid run id"]);
}

/** Maps RunRequestError (validation / safety gate) to 400 and anything else to 500. */
export function errorResponse(err: unknown) {
  if (isRunRequestError(err)) return badRequest(err.errors);
  return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
}

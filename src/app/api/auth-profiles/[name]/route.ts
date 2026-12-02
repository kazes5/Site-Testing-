import { NextRequest, NextResponse } from "next/server";
import { deleteProfile, isValidProfileName } from "@/lib/auth/store";
import { badRequest } from "@/lib/runs/http";

export const dynamic = "force-dynamic";

/** DELETE /api/auth-profiles/<name> → { deleted: true } or 404. */
export async function DELETE(_req: NextRequest, { params }: { params: { name: string } }) {
  if (!isValidProfileName(params.name)) return badRequest(["Invalid profile name"]);
  return deleteProfile(params.name)
    ? NextResponse.json({ deleted: true })
    : NextResponse.json({ error: `Login session "${params.name}" not found` }, { status: 404 });
}

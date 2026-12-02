import { NextRequest, NextResponse } from "next/server";
import { deleteFlow } from "@/lib/flows/store";

export const dynamic = "force-dynamic";

/** DELETE /api/flows/<id> → { deleted: true } or 404. */
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  return deleteFlow(params.id) ? NextResponse.json({ deleted: true }) : NextResponse.json({ error: "Flow not found" }, { status: 404 });
}

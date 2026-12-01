import { NextResponse } from "next/server";
import { getRunManager } from "@/lib/runs";

export const dynamic = "force-dynamic";

/** The action catalog for the New Run picker. */
export async function GET() {
  const actions = getRunManager()
    .actionRegistry.list()
    .map(({ id, label, description, category, kind, risk, dependsOn, defaultOptions }) => ({
      id,
      label,
      description,
      category,
      kind,
      risk,
      dependsOn,
      defaultOptions,
    }));
  return NextResponse.json({ actions });
}

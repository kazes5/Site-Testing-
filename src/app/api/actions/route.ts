import { NextResponse } from "next/server";
import { getRunManager } from "@/lib/runs";

export const dynamic = "force-dynamic";

/** The action catalog for the New Run picker. */
export async function GET() {
  const actions = getRunManager()
    .actionRegistry.list()
    .map((def) => {
      const availability = def.isAvailable?.() ?? { available: true };
      return {
        id: def.id,
        label: def.label,
        description: def.description,
        category: def.category,
        kind: def.kind,
        risk: def.risk,
        dependsOn: def.dependsOn,
        runsAfter: def.runsAfter ?? [],
        defaultOptions: def.defaultOptions,
        available: availability.available,
        unavailableReason: availability.reason ?? null,
      };
    });
  return NextResponse.json({ actions });
}

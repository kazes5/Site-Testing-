import { NextResponse } from "next/server";
import { listProfiles } from "@/lib/auth/store";

export const dynamic = "force-dynamic";

/** GET /api/auth-profiles → { profiles: AuthProfileMeta[] } (metadata only, never cookie values). */
export async function GET() {
  try {
    return NextResponse.json({ profiles: listProfiles() });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

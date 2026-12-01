// OWNER: dev A (Phase 3). Placeholder until implemented.
import type { ReportModel } from "./types";

/** Reads a finished run folder (run.json, sitemap.json, graph.json, actions/*\/result.json, report/branding.json) and builds the report model. */
export async function buildReport(_runDir: string): Promise<ReportModel> {
  throw new Error("buildReport is not implemented yet");
}

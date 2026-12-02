// Where a run's report stands, from the run state and the latest report_ready event. Shared
// by the run dashboard (Report button) and the report page.
import type { RunState } from "@/lib/runs/types";
import type { Edition, ReportFormat } from "@/lib/report/types";
import { TERMINAL, type ReportStatus } from "@/components/run/useRunEvents";

/**
 * running  = the run hasn't finished; the report is built when it does.
 * checking = finished long ago; still reading the events after the terminal status (the
 *            first stream ends there, report_ready comes after it).
 * building = finished moments ago; waiting for report_ready.
 * ready    = report_ready arrived without an error.
 * failed   = report_ready carried an error.
 * unknown  = finished, but no report_ready seen (a run from before reports, or the wait ran
 *            out): the report API builds report.json on demand.
 */
export type ReportAvailability = "running" | "checking" | "building" | "ready" | "failed" | "unknown";

/** How long after a run finishes we wait for report_ready before asking the API directly. */
export const BUILD_WINDOW_MS = 3 * 60 * 1000;

export function reportAvailability(
  run: RunState,
  live: { report: ReportStatus | null; reportChecked: boolean; reportWaitOver: boolean },
  now = Date.now()
): ReportAvailability {
  if (!TERMINAL.includes(run.status)) return "running";
  if (live.report) return live.report.error ? "failed" : "ready";
  const finished = run.finishedAt ? new Date(run.finishedAt).getTime() : 0;
  if (!live.reportWaitOver && now - finished < BUILD_WINDOW_MS) return "building";
  if (!live.reportChecked && !live.reportWaitOver) return "checking";
  return "unknown";
}

export const reportPageUrl = (runId: string, edition?: Edition) =>
  `/runs/${encodeURIComponent(runId)}/report${edition && edition !== "client" ? `?edition=${edition}` : ""}`;

export const reportApiUrl = (runId: string) => `/api/runs/${encodeURIComponent(runId)}/report`;

/** GET /api/runs/<id>/report?format=…&edition=…&download=1 */
export function reportDownloadUrl(runId: string, format: ReportFormat, edition: Edition): string {
  return `${reportApiUrl(runId)}?format=${format}&edition=${edition}&download=1`;
}

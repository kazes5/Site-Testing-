// OWNER: dev B (Phase 3). Placeholder until implemented.
import type { Edition, ReportModel } from "../types";

/**
 * Self-contained HTML for one edition: renders template/ReportDocument with
 * react-dom/server, inlines template/report.css, embeds images as (downscaled) data URIs.
 */
export async function renderReportHtml(_model: ReportModel, _edition: Edition, _opts: { runDir: string }): Promise<string> {
  throw new Error("renderReportHtml is not implemented yet");
}

// OWNER: dev B (Phase 3). Placeholder until implemented.
import type { Edition, ReportModel } from "../types";

/** A4 PDF of one edition (Playwright page.pdf on the self-contained HTML), header/footer with URL and page numbers. */
export async function renderReportPdf(_model: ReportModel, _edition: Edition, _opts: { runDir: string }): Promise<Buffer> {
  throw new Error("renderReportPdf is not implemented yet");
}

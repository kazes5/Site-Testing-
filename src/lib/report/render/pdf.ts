// OWNER: dev B (Phase 3).
import { redactUrl } from "../../safety/redact";
import type { Edition, ReportModel } from "../types";
import { withOfflinePage } from "./browser";
import { EDITION_LABEL, escapeHtml, renderReportHtml } from "./html";

const BAND = "font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;font-size:8px;color:#444;width:100%;padding:0 14mm;display:flex;justify-content:space-between;gap:12px;";

export function pdfHeaderTemplate(model: ReportModel, edition: Edition): string {
  return `<div style="${BAND}"><span>${escapeHtml(model.run.host)}</span><span>${escapeHtml(EDITION_LABEL[edition])}</span></div>`;
}

export function pdfFooterTemplate(model: ReportModel): string {
  const url = redactUrl(model.run.url);
  const shown = url.length > 90 ? `${url.slice(0, 87)}…` : url;
  return `<div style="${BAND}"><span style="overflow:hidden;white-space:nowrap">${escapeHtml(shown)}</span><span style="white-space:nowrap">Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`;
}

/**
 * A4 PDF of one edition (Playwright page.pdf on the self-contained HTML), header/footer with
 * URL and page numbers. `html` reuses an already rendered (cached) HTML file of the same edition.
 */
export async function renderReportPdf(model: ReportModel, edition: Edition, opts: { runDir: string; html?: string }): Promise<Buffer> {
  const html = opts.html ?? (await renderReportHtml(model, edition, opts));
  return withOfflinePage(async (page) => {
    await page.setContent(html, { waitUntil: "load" });
    await page.emulateMedia({ media: "print" });
    const pdf = await page.pdf({
      format: "A4",
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: pdfHeaderTemplate(model, edition),
      footerTemplate: pdfFooterTemplate(model),
      margin: { top: "18mm", bottom: "18mm", left: "14mm", right: "14mm" },
    });
    return Buffer.from(pdf);
  });
}

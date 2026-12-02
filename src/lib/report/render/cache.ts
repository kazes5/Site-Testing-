// OWNER: dev B (Phase 3). Cached report renders for the report API: report.json is the
// source; HTML/PDF per edition and the CSVs are rendered on first request and cached next to
// it (report/report-<edition>.html|pdf, findings.csv, tests.csv). generateReport() removes
// them when the model is rebuilt; a cache file older than report.json is re-rendered too.
import fs from "fs";
import path from "path";
import { generateReport, readReport, reportDir } from "../index";
import type { Edition, ReportFormat, ReportModel } from "../types";
import { renderFindingsCsv, renderTestsCsv } from "./csv";
import { renderReportHtml } from "./html";
import { renderReportPdf } from "./pdf";

export const REPORT_FORMATS: ReportFormat[] = ["json", "html", "pdf", "csv-findings", "csv-tests"];
export const EDITIONS: Edition[] = ["client", "technical"];

export const CONTENT_TYPES: Record<ReportFormat, string> = {
  json: "application/json",
  html: "text/html; charset=utf-8",
  pdf: "application/pdf",
  "csv-findings": "text/csv; charset=utf-8",
  "csv-tests": "text/csv; charset=utf-8",
};

/** Cache file name inside report/ (matches what generateReport clears). */
export function renderFileName(format: ReportFormat, edition: Edition): string {
  switch (format) {
    case "json":
      return "report.json";
    case "html":
    case "pdf":
      return `report-${edition}.${format}`;
    case "csv-findings":
      return "findings.csv";
    case "csv-tests":
      return "tests.csv";
  }
}

/** Download file name, e.g. shop.example.com-report-client.pdf. */
export function downloadName(model: ReportModel, format: ReportFormat, edition: Edition): string {
  const host = (model.run.host || "site").replace(/[^a-z0-9.-]/gi, "_");
  switch (format) {
    case "json":
      return `${host}-report.json`;
    case "html":
    case "pdf":
      return `${host}-report-${edition}.${format}`;
    case "csv-findings":
      return `${host}-findings.csv`;
    case "csv-tests":
      return `${host}-tests.csv`;
  }
}

// One render per file at a time, even with concurrent requests (kept across dev hot reloads).
const g = globalThis as unknown as { __seReportRenders?: Map<string, Promise<Buffer>> };
const inflight = (g.__seReportRenders ??= new Map());

function writeAtomic(file: string, body: Buffer | string): void {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, body);
  fs.renameSync(tmp, file);
}

function freshCache(file: string, modelFile: string): Buffer | null {
  try {
    if (fs.statSync(file).mtimeMs >= fs.statSync(modelFile).mtimeMs) return fs.readFileSync(file);
  } catch {
    /* missing */
  }
  return null;
}

/** report.json, built first when it is missing. */
export async function ensureReport(runDir: string): Promise<{ model: ReportModel; generated: boolean }> {
  const existing = readReport(runDir);
  if (existing) return { model: existing, generated: false };
  return { model: await generateReport(runDir), generated: true };
}

export interface RenderedReport {
  body: Buffer;
  model: ReportModel;
  cache: "hit" | "miss";
  file: string;
}

/** One format/edition of the report, from the cache or freshly rendered (and then cached). */
export async function getRenderedReport(runDir: string, format: ReportFormat, edition: Edition): Promise<RenderedReport> {
  const { model } = await ensureReport(runDir);
  const dir = reportDir(runDir);
  const modelFile = path.join(dir, "report.json");
  const file = path.join(dir, renderFileName(format, edition));
  if (format === "json") return { body: fs.readFileSync(modelFile), model, cache: "hit", file };

  const cached = freshCache(file, modelFile);
  if (cached) return { body: cached, model, cache: "hit", file };

  let pending = inflight.get(file);
  if (!pending) {
    pending = (async () => {
      let body: Buffer;
      if (format === "html") body = Buffer.from(await renderReportHtml(model, edition, { runDir }));
      else if (format === "pdf") {
        const html = (await getRenderedReport(runDir, "html", edition)).body.toString("utf-8");
        body = await renderReportPdf(model, edition, { runDir, html });
      } else if (format === "csv-findings") body = Buffer.from(renderFindingsCsv(model, runDir));
      else body = Buffer.from(renderTestsCsv(model, runDir));
      // Don't cache a render of a model that was regenerated meanwhile.
      if (readReport(runDir)?.generatedAt === model.generatedAt) {
        fs.mkdirSync(dir, { recursive: true });
        writeAtomic(file, body);
      }
      return body;
    })().finally(() => inflight.delete(file));
    inflight.set(file, pending);
  }
  return { body: await pending, model, cache: "miss", file };
}

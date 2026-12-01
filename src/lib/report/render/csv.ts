// OWNER: dev B (Phase 3).
// findings.csv and tests.csv: technical exports, one row per finding / test record, read
// from the action results so the rows add up to exactly what the actions reported.
import fs from "fs";
import path from "path";
import type { Finding } from "../../actions/types";
import { redactDeep, redactUrl } from "../../safety/redact";
import type { TestRecord } from "../../steps/types";
import type { ReportModel } from "../types";

type Cell = string | number | boolean | null | undefined;

/** Cells a spreadsheet would treat as a formula (OWASP CSV injection list). */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * One RFC 4180 field. Text that a spreadsheet would run as a formula gets a leading
 * apostrophe; fields with a comma, quote, CR or LF are quoted with quotes doubled.
 * Numbers are written as-is (a negative number is data, not a formula).
 */
export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  let s = typeof value === "boolean" ? String(value) : value;
  if (FORMULA_START.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** RFC 4180 document: CRLF line breaks, header row first, trailing CRLF. */
export function toCsv(header: string[], rows: Cell[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

interface ResultFile {
  findings?: Finding[];
  data?: { records?: TestRecord[] } | null;
}

function readResult(runDir: string, actionId: string): ResultFile | null {
  if (!/^[a-z0-9-]{1,64}$/.test(actionId)) return null;
  const file = path.join(runDir, "actions", actionId, "result.json");
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")) as ResultFile;
  } catch {
    return null;
  }
}

function actionIds(model: ReportModel): string[] {
  const ids = model.actions.map((a) => a.id);
  for (const s of model.sections) if (!ids.includes(s.actionId)) ids.push(s.actionId);
  return ids;
}

const url = (u: string | undefined) => (u ? redactUrl(u) : "");

export const FINDINGS_COLUMNS = [
  "action",
  "rule_id",
  "severity",
  "title",
  "description",
  "recommendation",
  "url",
  "page_id",
  "locator",
  "occurrences",
  "help_url",
  "evidence_snippet",
  "evidence_value",
  "evidence_request",
  "evidence_screenshot",
  "finding_id",
];

/** findings.csv / tests.csv (technical data; RFC 4180 quoting; formula-injection safe). */
export function renderFindingsCsv(model: ReportModel, runDir: string): string {
  const rows: Cell[][] = [];
  let fromResults = false;
  for (const actionId of actionIds(model)) {
    const result = readResult(runDir, actionId);
    if (!result) continue;
    fromResults = true;
    for (const f of result.findings ?? []) {
      const ev = f.evidence ?? {};
      rows.push([
        f.actionId ?? actionId,
        f.ruleId,
        f.severity,
        f.title,
        f.description,
        f.recommendation,
        url(f.url),
        f.pageId,
        f.locator,
        f.occurrences ?? 1,
        f.helpUrl,
        ev.snippet,
        ev.value,
        ev.request === undefined ? "" : JSON.stringify(redactDeep(ev.request)),
        ev.screenshot,
        f.id,
      ]);
    }
  }
  if (!fromResults) {
    // No action results next to the model (e.g. a copied report.json): one row per affected page.
    for (const s of model.sections) {
      for (const g of s.findings) {
        const affected = g.affected.length ? g.affected : [{}];
        for (const a of affected as typeof g.affected) {
          rows.push([
            s.actionId,
            g.ruleId,
            g.severity,
            g.title,
            g.whatItMeans,
            g.recommendation,
            url(a.url),
            a.pageId,
            a.locator,
            g.affected.length ? 1 : g.occurrences,
            g.helpUrl,
            a.evidence?.snippet,
            a.evidence?.value,
            a.evidence?.request,
            a.evidence?.screenshot,
            "",
          ]);
        }
      }
    }
  }
  return toCsv(FINDINGS_COLUMNS, rows);
}

export const TESTS_COLUMNS = ["action", "test_id", "title", "status", "duration_ms", "page_id", "page_url", "error", "failed_step", "steps", "screenshot"];

export function renderTestsCsv(model: ReportModel, runDir: string): string {
  const rows: Cell[][] = [];
  for (const actionId of actionIds(model)) {
    const records = readResult(runDir, actionId)?.data?.records;
    if (!Array.isArray(records)) continue;
    for (const r of records) {
      const failed = r.steps?.find((s) => s.status === "failed");
      rows.push([
        r.actionId ?? actionId,
        r.id,
        r.title,
        r.status,
        r.durationMs,
        r.pageId,
        url(r.pageUrl),
        r.error,
        failed ? `${failed.index + 1}. ${failed.title}` : "",
        r.steps?.length ?? 0,
        r.screenshot,
      ]);
    }
  }
  return toCsv(TESTS_COLUMNS, rows);
}

// Reads everything the report needs from a run folder. Missing or unreadable optional files
// become null / empty so a report can always be built from whatever the run produced (a
// cancelled run, a failed crawl); only run.json is required.
import fs from "fs";
import path from "path";
import type { ActionResultResponse } from "../../actions/results";
import type { Finding, Severity } from "../../actions/types";
import { SEVERITIES } from "../../actions/types";
import type { SiteGraph } from "../../map/graph";
import type { RunEvent, RunState } from "../../runs/types";
import type { Sitemap } from "../../types";
import type { ReportBranding } from "../types";

export interface RunInputs {
  runDir: string;
  state: RunState;
  sitemap: Sitemap | null;
  graph: SiteGraph | null;
  /** actions/<id>/result.json for every action of the run that has one, keyed by action id. */
  results: Map<string, ActionResultResponse>;
  events: RunEvent[];
  branding: ReportBranding | null;
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")) as T;
  } catch {
    return null;
  }
}

function readEvents(file: string): RunEvent[] {
  let text = "";
  try {
    text = fs.readFileSync(file, "utf-8");
  } catch {
    return [];
  }
  const out: RunEvent[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* torn line */
    }
  }
  return out;
}

function emptyCounts(): Record<Severity, number> {
  return Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<Severity, number>;
}

/** Makes a result.json safe to work with: arrays where arrays are expected, counts for every severity. */
function normalizeResult(actionId: string, raw: Partial<ActionResultResponse> | null): ActionResultResponse | null {
  if (!raw || typeof raw !== "object") return null;
  const findings: Finding[] = Array.isArray(raw.findings) ? raw.findings.filter((f) => f && typeof f.ruleId === "string") : [];
  const summary = raw.summary && typeof raw.summary === "object" ? raw.summary : { metrics: [], findingCounts: emptyCounts() };
  const counts = emptyCounts();
  if (summary.findingCounts && typeof summary.findingCounts === "object") {
    for (const s of SEVERITIES) counts[s] = Number(summary.findingCounts[s]) || 0;
  } else {
    for (const f of findings) counts[f.severity] = (counts[f.severity] ?? 0) + 1;
  }
  return {
    actionId,
    summary: { ...summary, metrics: Array.isArray(summary.metrics) ? summary.metrics : [], findingCounts: counts },
    findings,
    data: raw.data ?? null,
  };
}

const MAX_TEXT = 200;
const MAX_INTRO = 1000;
const MAX_LOGO_CHARS = Math.ceil((200 * 1024 * 4) / 3) + 64; // 200 kB as base64, plus the data: prefix

/** Accepts only the documented fields, trims them to the API limits and drops a logo that is not a PNG/JPEG data URL. */
export function sanitizeBranding(raw: unknown): ReportBranding | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
  const out: ReportBranding = {};
  const clientName = text(r.clientName, MAX_TEXT);
  const preparedBy = text(r.preparedBy, MAX_TEXT);
  const intro = text(r.intro, MAX_INTRO);
  if (clientName) out.clientName = clientName;
  if (preparedBy) out.preparedBy = preparedBy;
  if (intro) out.intro = intro;
  if (
    typeof r.logoDataUrl === "string" &&
    r.logoDataUrl.length <= MAX_LOGO_CHARS &&
    /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(r.logoDataUrl)
  ) {
    out.logoDataUrl = r.logoDataUrl;
  }
  return Object.keys(out).length ? out : null;
}

export function loadRunInputs(runDir: string): RunInputs {
  const state = readJson<RunState>(path.join(runDir, "run.json"));
  if (!state || typeof state !== "object" || !Array.isArray(state.actions)) {
    throw new Error(`run.json not found or unreadable in ${path.basename(runDir)}`);
  }
  const results = new Map<string, ActionResultResponse>();
  for (const a of state.actions) {
    if (!/^[a-z0-9-]+$/i.test(a.id)) continue; // never join odd ids into a path
    const r = normalizeResult(a.id, readJson<Partial<ActionResultResponse>>(path.join(runDir, "actions", a.id, "result.json")));
    if (r) results.set(a.id, r);
  }
  const sitemap = readJson<Sitemap>(path.join(runDir, "sitemap.json"));
  return {
    runDir,
    state,
    sitemap: sitemap && Array.isArray(sitemap.pages) ? sitemap : null,
    graph: readJson<SiteGraph>(path.join(runDir, "graph.json")),
    results,
    events: readEvents(path.join(runDir, "events.ndjson")),
    branding: sanitizeBranding(readJson<unknown>(path.join(runDir, "report", "branding.json"))),
  };
}

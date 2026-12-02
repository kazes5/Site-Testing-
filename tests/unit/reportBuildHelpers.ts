// Hand-made run folders for the report model tests: write exactly the files buildReport reads.
import fs from "fs";
import os from "os";
import path from "path";
import type { ActionSummary, Finding, FindingInput, Severity } from "@/lib/actions/types";
import type { ActionState, RunEvent, RunEventPayload, RunState } from "@/lib/runs/types";
import type { PageRecord, Sitemap } from "@/lib/types";

export const ORIGIN = "https://shop.example.com";

let counter = 0;

export function finding(actionId: string, f: FindingInput): Finding {
  return { id: f.id ?? `${actionId}-${++counter}`, actionId, ...f };
}

export function result<T>(actionId: string, findings: Finding[], data: T, summary: Partial<Omit<ActionSummary, "findingCounts">> = {}) {
  const findingCounts: Record<Severity, number> = { critical: 0, serious: 0, moderate: 0, minor: 0, info: 0 };
  for (const f of findings) findingCounts[f.severity]++;
  return { actionId, summary: { metrics: [], ...summary, findingCounts }, findings, data };
}

export function page(id: string, p: string, extra: Partial<PageRecord> = {}): PageRecord {
  return {
    id,
    url: `${ORIGIN}${p}`,
    title: id,
    status: 200,
    screenshotPath: `/abs/${id}.png`,
    screenshotFile: `screenshots/${id}.png`,
    depth: p === "/" ? 0 : 1,
    foundVia: p === "/" ? ["seed"] : ["link"],
    elements: [],
    links: [],
    ...extra,
  };
}

export function action(id: string, extra: Partial<ActionState> = {}): ActionState {
  const kinds: Record<string, ActionState["kind"]> = { discover: "foundation", extract: "page-collector", smoke: "page-collector", headers: "page-collector", review: "gate" };
  return {
    id,
    label: id.charAt(0).toUpperCase() + id.slice(1),
    kind: kinds[id] ?? "site",
    risk: id === "form-validation" ? "interactive" : "passive",
    autoIncluded: false,
    options: {},
    status: "succeeded",
    startedAt: "2026-12-01T10:00:01.000Z",
    finishedAt: "2026-12-01T10:01:00.000Z",
    ...extra,
  };
}

export function runState(actions: ActionState[], extra: Partial<RunState> = {}): RunState {
  return {
    version: 2,
    runId: "run-1764583200000-abcdef",
    url: `${ORIGIN}/`,
    createdAt: "2026-12-01T10:00:00.000Z",
    startedAt: "2026-12-01T10:00:00.500Z",
    finishedAt: "2026-12-01T10:02:30.500Z",
    status: "completed",
    settings: { headless: true, maxPages: 20, maxDepth: 2, delayMs: 0, respectRobots: true },
    safety: {
      host: "shop.example.com",
      hostLabel: "production",
      interactiveMode: "read-only",
      intrusiveAllowed: false,
      optIns: { formSubmissions: false, intrusive: false },
      confirmedHost: null,
      attestedAt: "2026-12-01T10:00:00.000Z",
    },
    actions,
    ...extra,
  };
}

export interface RunFolder {
  state: RunState;
  sitemap?: Sitemap | null;
  results?: Record<string, unknown>;
  events?: RunEventPayload[];
  branding?: unknown;
  files?: Record<string, string>; // extra run-relative files
}

/** Writes a run folder under a fresh temp dir and returns its path. */
export function makeRunDir(f: RunFolder): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "se-report-"));
  const dir = path.join(root, "runs", f.state.runId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "run.json"), JSON.stringify(f.state, null, 2));
  if (f.sitemap) fs.writeFileSync(path.join(dir, "sitemap.json"), JSON.stringify(f.sitemap));
  for (const [id, r] of Object.entries(f.results ?? {})) {
    fs.mkdirSync(path.join(dir, "actions", id), { recursive: true });
    fs.writeFileSync(path.join(dir, "actions", id, "result.json"), JSON.stringify(r));
  }
  if (f.events) {
    const lines = f.events.map((e, i) => JSON.stringify({ ...e, seq: i + 1, ts: "2026-12-01T10:00:00.000Z" } as RunEvent));
    fs.writeFileSync(path.join(dir, "events.ndjson"), lines.join("\n") + "\n");
  }
  if (f.branding !== undefined) {
    fs.mkdirSync(path.join(dir, "report"), { recursive: true });
    fs.writeFileSync(path.join(dir, "report", "branding.json"), typeof f.branding === "string" ? f.branding : JSON.stringify(f.branding));
  }
  for (const [rel, content] of Object.entries(f.files ?? {})) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  return dir;
}

export function sitemapOf(pages: PageRecord[], extra: Partial<Sitemap> = {}): Sitemap {
  return { runId: "run-1764583200000-abcdef", seedUrl: `${ORIGIN}/`, origin: ORIGIN, crawledAt: "2026-12-01T10:00:30.000Z", pages, ...extra };
}

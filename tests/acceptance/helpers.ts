// Shared helpers for the Phase 2 acceptance suite. Every test file starts its own fixture
// site, its own SE_DATA_DIR and its own RunManager, and drives real runs on the /qa/ section.
import fs from "fs";
import os from "os";
import path from "path";
import type { ActionRegistry } from "@/lib/actions/registry";
import type { ActionSummary, Finding } from "@/lib/actions/types";
import { createRegistry, getRunManager } from "@/lib/runs";
import { RunManager } from "@/lib/runs/runManager";
import { readRunState } from "@/lib/runs/runStore";
import type { HostLabel, RunEvent, RunRequest, RunState } from "@/lib/runs/types";
import type { AppSettings } from "@/lib/safety/settings";
import type { Sitemap } from "@/lib/types";
import { startFixtureSite, FixtureSite } from "../fixtures/site";

export const REPO_ROOT = path.resolve(__dirname, "..", "..");

/** Discover on the QA section: no sitemap (the main site's sitemap would add non-QA pages). */
export const QA_DISCOVER = { id: "discover", options: { useSitemap: false } };

/** The Starter tests preset (PLAN.md §2.8). */
export const STARTER_PRESET = ["discover", "extract", "smoke", "links", "form-validation", "headers"];

export interface ResultFile<T = unknown> {
  actionId: string;
  summary: ActionSummary;
  findings: Finding[];
  data: T;
}

export interface QaEnv {
  site: FixtureSite;
  dataDir: string;
  manager: RunManager;
  registry: ActionRegistry;
  seed: string; // `${site.url}qa/`
  host: string; // "127.0.0.1"
  close(): Promise<void>;
}

export interface QaEnvOptions {
  hostLabels?: Record<string, HostLabel>;
  /**
   * Put SE_DATA_DIR inside the repository (under the gitignored test-results/.qa-acceptance/; the leading dot keeps tsc from scanning exported specs) instead of the
   * OS temp dir, as the real app's data/ folder is. The exported suite then resolves
   * @playwright/test from the repository's node_modules when plain Playwright runs it.
   */
  dataDirInRepo?: boolean;
  /** Custom registry (e.g. with a stub ai-plan). Defaults to createRegistry(). */
  registry?: ActionRegistry;
  /**
   * Use the app's own RunManager singleton (getRunManager(): the web server's wiring, which builds
   * the report when a run finishes and emits report_ready) instead of a bare RunManager. The
   * report API route handlers use the same singleton. One per test file (the singleton is per
   * process; vitest runs each file in its own fork).
   */
  appManager?: boolean;
}

export function writeSettings(dataDir: string, settings: Partial<AppSettings>): void {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(
    path.join(dataDir, "settings.json"),
    JSON.stringify({ hostLabels: {}, denylistExtra: [], allowlistExtra: [], ...settings }, null, 2)
  );
}

export async function startQaEnv(opts: QaEnvOptions = {}): Promise<QaEnv> {
  const site = await startFixtureSite();
  const parent = opts.dataDirInRepo ? path.join(REPO_ROOT, "test-results", ".qa-acceptance") : os.tmpdir();
  fs.mkdirSync(parent, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(parent, "se-qa-"));
  process.env.SE_DATA_DIR = dataDir;
  if (opts.hostLabels) writeSettings(dataDir, { hostLabels: opts.hostLabels });
  let registry = opts.registry ?? createRegistry();
  let manager: RunManager;
  if (opts.appManager) {
    manager = getRunManager();
    registry = (manager as unknown as { registry: ActionRegistry }).registry ?? registry;
  } else {
    manager = new RunManager({ registry });
  }
  return {
    site,
    dataDir,
    manager,
    registry,
    seed: `${site.url}qa/`,
    host: new URL(site.url).hostname,
    close: () => site.close(),
  };
}

export interface QaRun {
  runId: string;
  runDir: string;
  state: RunState;
  events: RunEvent[];
  result<T = unknown>(actionId: string): ResultFile<T>;
  hasResult(actionId: string): boolean;
  sitemap(): Sitemap;
  /** page id → URL path ("/qa/console"). */
  pathOfPage(pageId: string): string | undefined;
  pageIdOf(qaPath: string): string | undefined;
}

export type QaRunExtra = Partial<Omit<RunRequest, "url" | "actions">>;

/** Adds the QA discover options unless the caller passes its own discover entry. */
export function qaActions(actions: (string | { id: string; options?: unknown })[]): { id: string; options?: unknown }[] {
  const list = actions.map((a) => (typeof a === "string" ? { id: a } : a));
  const out = list.map((a) => (a.id === "discover" && a.options === undefined ? QA_DISCOVER : a));
  if (!out.some((a) => a.id === "discover")) out.unshift(QA_DISCOVER);
  return out;
}

/** Creates a run on the QA section (does not wait). */
export function createQaRun(env: QaEnv, actions: (string | { id: string; options?: unknown })[], extra: QaRunExtra = {}): RunState {
  return env.manager.createRun({
    url: env.seed,
    actions: qaActions(actions),
    attestation: true,
    ...extra,
    settings: { maxPages: 30, maxDepth: 2, ...(extra.settings ?? {}) },
  });
}

export function openRun(env: QaEnv, runId: string): QaRun {
  const runDir = path.join(env.dataDir, "runs", runId);
  const state = readRunState(runId)!;
  let sm: Sitemap | null = null;
  const sitemap = () => (sm ??= JSON.parse(fs.readFileSync(path.join(runDir, "sitemap.json"), "utf-8")) as Sitemap);
  const resultPath = (id: string) => path.join(runDir, "actions", id, "result.json");
  return {
    runId,
    runDir,
    state,
    events: env.manager.eventLog(runId).readSince(0),
    hasResult: (id) => fs.existsSync(resultPath(id)),
    result: <T,>(id: string) => {
      const file = resultPath(id);
      if (!fs.existsSync(file)) {
        const a = state.actions.find((x) => x.id === id);
        throw new Error(`No result for "${id}" (action status: ${a ? `${a.status}${a.error ? ` — ${a.error}` : ""}${a.skipReason ? ` — ${a.skipReason}` : ""}` : "not in run"})`);
      }
      return JSON.parse(fs.readFileSync(file, "utf-8")) as ResultFile<T>;
    },
    sitemap,
    pathOfPage: (pageId) => {
      const p = sitemap().pages.find((x) => x.id === pageId);
      return p ? new URL(p.url).pathname : undefined;
    },
    pageIdOf: (qaPath) => sitemap().pages.find((x) => samePath(x.url, qaPath))?.id,
  };
}

/** Creates a run on the QA section and waits until the queue is idle. */
export async function runQa(env: QaEnv, actions: (string | { id: string; options?: unknown })[], extra: QaRunExtra = {}): Promise<QaRun> {
  const created = createQaRun(env, actions, extra);
  await env.manager.idle();
  return openRun(env, created.runId);
}

export async function waitFor(predicate: () => boolean, timeoutMs = 120_000, what = "condition"): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** URL path without a trailing slash ("/qa/" → "/qa"). Accepts absolute or relative URLs. */
export function pathOf(url: string): string {
  let p: string;
  try {
    p = new URL(url, "http://x").pathname;
  } catch {
    p = url;
  }
  return p.length > 1 ? p.replace(/\/$/, "") : p;
}

export function samePath(url: string, qaPath: string): boolean {
  return pathOf(url) === pathOf(qaPath);
}

export function actionStatuses(state: RunState): Record<string, string> {
  return Object.fromEntries(state.actions.map((a) => [a.id, a.status]));
}

/** Every file under dir (relative paths). */
export function listFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else out.push(path.relative(dir, full));
    }
  };
  walk(dir);
  return out.sort();
}

const BINARY = /\.(png|jpe?g|gif|webp|webm|zip|gz|ico|pdf|woff2?)$/i;

/** Text content of every non-binary file under dir. */
export function textFiles(dir: string): { file: string; text: string }[] {
  return listFiles(dir)
    .filter((f) => !BINARY.test(f))
    .map((file) => ({ file, text: fs.readFileSync(path.join(dir, file), "utf-8") }));
}

/** Files under dir whose text contains needle (binary files skipped). */
export function filesContaining(dir: string, needle: string): string[] {
  return textFiles(dir)
    .filter((f) => f.text.includes(needle))
    .map((f) => f.file);
}

export function findingText(f: Finding): string {
  return JSON.stringify(f);
}

export function findingsByRule(findings: Finding[], rule: string | RegExp): Finding[] {
  return findings.filter((f) => (typeof rule === "string" ? f.ruleId === rule : rule.test(f.ruleId)));
}

/** True when the finding is about the given QA page (its url, or the page id). */
export function findingIsOn(f: Finding, run: QaRun, qaPath: string): boolean {
  if (f.url && samePath(f.url, qaPath)) return true;
  if (f.pageId && run.pathOfPage(f.pageId) === pathOf(qaPath)) return true;
  return false;
}

/** Sum of a summary's finding counts. */
export function countOf(summary: ActionSummary): number {
  return Object.values(summary.findingCounts).reduce((a, b) => a + b, 0);
}

/** Removes the API keys ai-plan needs, for the duration of a test file. */
export function withoutAiKeys(): () => void {
  const saved = { a: process.env.ANTHROPIC_API_KEY, o: process.env.OPENROUTER_API_KEY };
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  return () => {
    if (saved.a !== undefined) process.env.ANTHROPIC_API_KEY = saved.a;
    if (saved.o !== undefined) process.env.OPENROUTER_API_KEY = saved.o;
  };
}

/** Imports a module by absolute path at runtime, so tsc does not need it to exist yet. */
export async function importAtRuntime<T = any>(relFromRepo: string): Promise<T> {
  const abs = path.join(REPO_ROOT, relFromRepo);
  return (await import(/* @vite-ignore */ abs)) as T;
}

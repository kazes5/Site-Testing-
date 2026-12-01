import type { Browser, Page } from "playwright";
import type { RiskTier, RunEventPayload, RunSettings, SafetyDecision } from "../runs/types";
import type { DangerousActionGuard } from "../safety/guard";

export type Severity = "critical" | "serious" | "moderate" | "minor" | "info";
export const SEVERITIES: Severity[] = ["critical", "serious", "moderate", "minor", "info"];

/** One issue found by any action — the single shape behind findings tables, the report and diffs. */
export interface Finding {
  id: string; // stable hash(actionId, ruleId, url, locator) so the same issue matches across runs
  actionId: string;
  ruleId: string; // e.g. "smoke:http-5xx", "axe:color-contrast"
  severity: Severity;
  title: string;
  description: string;
  recommendation: string;
  helpUrl?: string;
  pageId?: string;
  url?: string;
  locator?: string;
  flowId?: string;
  browser?: string;
  device?: string;
  evidence?: { screenshot?: string; snippet?: string; value?: string | number; request?: unknown };
  occurrences?: number;
}

export type FindingInput = Omit<Finding, "id" | "actionId"> & { id?: string };

export interface ActionSummary {
  score?: number; // 0–100 where meaningful
  metrics: { label: string; value: string | number; tone?: "good" | "warn" | "bad" }[];
  findingCounts: Record<Severity, number>;
  tests?: { passed: number; failed: number; skipped: number };
}

export interface PageContext {
  url: string;
  depth: number;
  pageId: string;
}

/**
 * A page collector runs *during* the foundation crawl, on each page while it is loaded, so
 * many checks share one page visit instead of each re-navigating the whole site.
 */
export interface PageCollector<R = unknown> {
  beforeNavigate?(page: Page, ctx: PageContext): Promise<void>;
  afterLoad(page: Page, ctx: PageContext): Promise<void>;
  finalize(): Promise<R> | R;
}

export interface ActionContext {
  runId: string;
  runDir: string;
  actionDir: string; // data/runs/<runId>/actions/<actionId>/ — created before run()
  actionId: string;
  url: string;
  settings: RunSettings;
  safety: SafetyDecision;
  signal: AbortSignal;
  guard: DangerousActionGuard;
  /** Collectors of the selected page-collector actions attached to this foundation action. */
  collectors: PageCollector[];

  emit(payload: RunEventPayload): void;
  event(name: string, data: unknown): void; // action-specific event
  progress(done: number, total?: number, message?: string): void;
  log(level: "info" | "warn" | "error", message: string): void;
  finding(f: FindingInput): void;
  /** Result data of another action in this run (actions/<id>/result.json → data). */
  artifact<T = unknown>(actionId: string): T | undefined;
  /** Gate actions: pause the run until the user submits input (or the run is cancelled). */
  waitForInput<T = unknown>(prompt?: string): Promise<T>;
  /** Launches Chromium honouring the run's headless/Watch setting. Caller closes it. */
  launchBrowser(): Promise<Browser>;
}

export interface ActionDefinition<Options = any, Result = any> {
  id: string;
  label: string;
  description: string;
  category: "Mapping" | "Functional" | "Robustness" | "Non-functional" | "Security" | "Maintenance" | "Suite";
  kind: "foundation" | "page-collector" | "site" | "gate";
  risk: RiskTier;
  dependsOn: string[];
  /**
   * Soft ordering: if any of these are part of the same run, this action runs after them,
   * but they are neither added automatically nor required to succeed (e.g. export-suite
   * runs after whichever test actions were selected).
   */
  runsAfter?: string[];
  defaultOptions: Options;
  /**
   * Whether the action can run in this environment (e.g. ai-plan needs an API key). The
   * picker greys out unavailable actions and shows the reason; createRun rejects them.
   */
  isAvailable?(): { available: boolean; reason?: string };
  /** Validate/normalise user-supplied options; throw to reject. Defaults to a shallow merge. */
  parseOptions?(raw: unknown): Options;
  /** page-collector actions only. */
  collector?(ctx: ActionContext, options: Options): PageCollector<Result>;
  /** foundation, site and gate actions. */
  run?(ctx: ActionContext, options: Options): Promise<Result>;
  summarize?(result: Result): Partial<Omit<ActionSummary, "findingCounts">>;
}

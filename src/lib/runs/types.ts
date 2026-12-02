import type { ActionSummary, Finding } from "../actions/types";
import type { TestRecord } from "../steps/types";

export type RiskTier = "passive" | "interactive" | "intrusive";
export type HostLabel = "production" | "staging" | "demo";

export type RunStatus =
  | "queued"
  | "running"
  | "awaiting_input"
  | "completed"
  | "completed_with_errors"
  | "failed"
  | "cancelled"
  | "interrupted";

export type ActionStatus = "pending" | "running" | "awaiting_input" | "succeeded" | "failed" | "skipped" | "cancelled";

export interface RunSettings {
  headless: boolean; // false = "Watch" mode (visible browser, as in v1)
  maxPages: number;
  maxDepth: number;
  includePatterns?: string[];
  excludePatterns?: string[];
  delayMs: number; // politeness delay between page loads
  respectRobots: boolean; // skip URLs disallowed by robots.txt (the seed URL is always crawled)
  authProfile?: string | null; // name of a saved login session (data/auth/<name>.json) used by every browser context of the run
}

export const DEFAULT_RUN_SETTINGS: RunSettings = {
  headless: true,
  maxPages: 20,
  maxDepth: 2,
  delayMs: 0,
  respectRobots: true,
};

export interface SafetyOptIns {
  formSubmissions: boolean; // lifts read-only mode for interactive actions on production hosts
  intrusive: boolean; // allows intrusive actions (injection, rate limits, IDOR) for this run
}

/** The outcome of the safety gate for one run, persisted in run.json and printed in the report. */
export interface SafetyDecision {
  host: string;
  hostLabel: HostLabel;
  interactiveMode: "read-only" | "full";
  intrusiveAllowed: boolean;
  optIns: SafetyOptIns;
  confirmedHost: string | null; // hostname typed by the user, when an opt-in needed it
  attestedAt: string; // "I own this site or have permission to test it"
}

export interface ActionState {
  id: string;
  label: string;
  kind: "foundation" | "page-collector" | "site" | "gate";
  risk: RiskTier;
  autoIncluded: boolean; // added because another selected action depends on it
  options: unknown;
  status: ActionStatus;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  skipReason?: string;
  progress?: { done: number; total?: number; message?: string };
  summary?: ActionSummary;
}

export interface RunState {
  version: 2;
  runId: string;
  url: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  status: RunStatus;
  error?: string;
  settings: RunSettings;
  safety: SafetyDecision;
  actions: ActionState[]; // in execution order
}

/** What a client sends to start a run (validated with zod in RunManager.createRun). */
export interface RunRequest {
  url: string;
  actions: { id: string; options?: unknown }[];
  settings?: Partial<RunSettings>;
  attestation: boolean;
  optIns?: Partial<SafetyOptIns>;
  confirmHost?: string;
}

export type RunEventPayload =
  | { type: "run_status"; status: RunStatus; error?: string }
  | { type: "action_status"; actionId: string; status: ActionStatus; error?: string; reason?: string }
  | { type: "action_progress"; actionId: string; done: number; total?: number; message?: string }
  | { type: "action_summary"; actionId: string; summary: ActionSummary }
  | { type: "awaiting_input"; actionId: string; prompt?: string }
  | { type: "finding"; actionId: string; finding: Finding }
  | { type: "request_blocked"; actionId?: string; method: string; url: string; reason: string }
  | { type: "action_skipped_dangerous"; actionId: string; label: string | null; locator?: string; matched: string }
  | { type: "log"; level: "info" | "warn" | "error"; actionId?: string; message: string }
  | { type: "test_result"; actionId: string; record: TestRecord }
  | { type: "report_ready"; generatedAt: string; error?: string }
  // Action-specific events (e.g. the crawler's page_found / page_captured), passed through as-is.
  | { type: "action_event"; actionId: string; name: string; data: unknown };

export type RunEvent = RunEventPayload & { seq: number; ts: string };

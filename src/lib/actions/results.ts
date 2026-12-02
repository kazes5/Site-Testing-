// Result data shapes for each action (the `data` field of actions/<id>/result.json).
// This file is the contract between the action implementations and the dashboard views.
import type { TestPlan } from "../types";
import type { GeneratedTest, TestRecord } from "../steps/types";

/** What GET /api/runs/<id>/actions/<actionId> returns (actions/<id>/result.json). */
export interface ActionResultResponse<T = unknown> {
  actionId: string;
  summary: import("./types").ActionSummary;
  findings: import("./types").Finding[];
  data: T;
}

/** Any action that produces tests puts them here; export-suite compiles every `tests` list. */
export interface TestActionData {
  tests: GeneratedTest[];
  records: TestRecord[]; // results of running the tests in-app (may be empty if not run in-app)
}

// ---------- smoke (page collector on discover) ----------
export interface SmokePage {
  pageId: string;
  url: string;
  status: number;
  consoleErrors: string[]; // first 20, redacted
  pageErrors: string[]; // uncaught exceptions, first 20
  failedRequests: { url: string; status: number | null; error?: string; resourceType: string }[];
  mixedContent: string[]; // http:// sub-resources on an https page
  passed: boolean;
}
export interface SmokeData extends TestActionData {
  pages: SmokePage[];
}

// ---------- links (site action) ----------
export interface LinkCheck {
  url: string;
  external: boolean;
  status: number | null; // final status; null when the request failed
  error?: string;
  redirectChain: string[]; // every hop before the final URL
  finalUrl: string | null;
  foundOn: string[]; // page ids
  ok: boolean;
  checkedWith: "crawl" | "HEAD" | "GET" | "skipped";
}
export interface LinksData {
  checkExternal: boolean;
  checked: number;
  broken: number;
  redirects: number;
  links: LinkCheck[];
}

// ---------- headers (page collector on discover) ----------
export interface HeaderCheckPage {
  pageId: string;
  url: string;
  https: boolean;
  headers: Record<string, string | null>; // the headers we check, lower-cased; null = missing
  cookies: { name: string; secure: boolean; httpOnly: boolean; sameSite: string | null }[]; // values never recorded
  /** Backend verdict per checked header (Phase 3); the UI shows this instead of guessing. */
  grades?: Record<string, HeaderGrade>;
}
export type HeaderGrade = "ok" | "missing" | "weak" | "n/a";
export interface HeadersData {
  pages: HeaderCheckPage[];
}

// ---------- form-validation (site action, interactive) ----------
export type FormCaseKind =
  | "empty-submit"
  | "required-blank"
  | "bad-format"
  | "too-short"
  | "too-long"
  | "below-min"
  | "above-max"
  | "valid-submit";
export type FormCaseOutcome =
  | "error-shown" // validation message / invalid state shown, no navigation, no request
  | "no-error" // nothing shown and nothing blocked (validation missing)
  | "blocked-request" // the browser tried to submit; the request guard aborted it (validation missing client-side)
  | "navigated" // the page navigated (only possible in full mode)
  | "accepted" // valid-submit succeeded (full mode only)
  | "skipped";
export interface FormCase {
  id: string;
  kind: FormCaseKind;
  field?: string; // field label or name
  value?: string; // value typed (passwords redacted)
  expected: string; // human-readable expectation
  outcome: FormCaseOutcome;
  passed: boolean;
  note?: string;
}
export interface FormValidationForm {
  pageId: string;
  url: string;
  formId: string;
  action: string;
  method: string;
  cases: FormCase[];
  skippedReason?: string; // e.g. "submit button matches the dangerous-action list"
}
export interface FormValidationData extends TestActionData {
  mode: "read-only" | "full";
  forms: FormValidationForm[];
  mutatingRequestsSent: number; // from RequestGuard; must be 0 in read-only mode
  blockedRequests: number;
}

// ---------- flows (site action, interactive; Phase 4) ----------
/** A UI state reached by clicking: a page, or a modal/state on the same URL. */
export interface FlowState {
  id: string; // page id for pages; "<pageId>~<hash>" for modal/state nodes
  kind: "page" | "modal" | "state";
  url: string;
  title: string;
  domSignature: string; // hash of the interactive-element set
  screenshot?: string; // run-relative
}
export interface FlowEdge {
  id: string;
  from: string; // FlowState id
  to: string | null; // null when the action failed or was skipped
  kind: "click" | "submit";
  label: string | null;
  locator: string;
  status: "explored" | "skipped-dangerous" | "skipped-limit" | "failed";
  urlChanged: boolean;
  modalOpened: boolean;
  domChanged: boolean;
  network: { method: string; url: string; status: number | null; blocked?: boolean }[]; // redacted URLs
  note?: string;
}
export interface FlowsData {
  mode: "read-only" | "full";
  identity: "anonymous" | { profile: string };
  states: FlowState[];
  edges: FlowEdge[];
  stats: { states: number; explored: number; skippedDangerous: number; skippedLimit: number; failed: number; blockedRequests: number; mutatingRequestsSent: number };
}

/** A path worth replaying: auto-derived from the flows graph or saved by the user from the map. */
export interface SavedFlow {
  id: string;
  name: string;
  host: string;
  startUrl: string;
  steps: import("../steps/types").Step[];
  createdAt: string;
  source: "auto" | "saved";
}

export interface FlowTestsData extends TestActionData {
  flows: SavedFlow[];
}
export interface NegativePathsData extends TestActionData {
  scenarios: { id: string; flowId: string; kind: "double-submit" | "back" | "reload" | "expired-session"; passed: boolean; note?: string }[];
}
export interface FuzzData extends TestActionData {
  mode: "read-only" | "full";
  fields: { pageId: string; url: string; formId: string | null; field: string; payloads: number; problems: number }[];
}

// ---------- ai-plan / review (v1 analyzer and plan editor, ported) ----------
export interface AiPlanData {
  provider: "anthropic" | "openrouter";
  model: string;
  plan: TestPlan;
}
/** Gate input: POST /api/runs/<id>/actions/review/input  { "input": { "plan": TestPlan } } */
export interface ReviewInput {
  plan: TestPlan;
}
export interface ReviewData {
  plan: TestPlan; // as approved, also written to <runDir>/test-plan.json
  approvedCount: number;
}

// ---------- export-suite / run-suite ----------
export interface SuiteData {
  dir: string; // "suite" (relative to the run folder)
  zip: string; // "suite/suite.zip"
  files: { path: string; tests: number }[]; // relative to the run folder
  testCount: number;
  sources: Record<string, number>; // tests per source action id
}
export interface RunSuiteData {
  records: TestRecord[];
  stats: { passed: number; failed: number; skipped: number; durationMs: number };
}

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

// ---------- security (Phase 6) ----------
/** auth-checks (passive): URLs seen while logged in, requested again without the session. */
export interface AuthCheckResult {
  url: string; // redacted
  kind: "page" | "api";
  loggedInStatus: number | null;
  loggedOutStatus: number | null;
  loggedOutRedirect: string | null; // where a logged-out request was redirected (redacted)
  verdict: "protected" | "exposed" | "public" | "error";
  note?: string;
}
export interface AuthChecksData {
  profile: string;
  checked: number;
  exposed: number;
  results: AuthCheckResult[];
  requestsSent?: number; // every request this action sent (logged-out checks, anonymous crawl, page reloads)
}

/** idor (intrusive): user A's object URLs replayed with user B's session. */
export interface IdorResult {
  url: string; // redacted
  ownerStatus: number | null;
  otherStatus: number | null;
  sameContent: boolean; // B received A's content (normalised comparison)
  verdict: "isolated" | "leaked" | "inconclusive";
  note?: string;
}
export interface IdorData {
  profileA: string;
  profileB: string;
  checked: number;
  leaked: number;
  results: IdorResult[];
  requestsSent?: number; // every request this action sent (owner, other user and logged-out replays)
}

/** injection (intrusive): harmless markers in URL parameters and form fields. */
export interface InjectionResult {
  pageId: string;
  url: string; // redacted page URL
  target: string; // "param:q" or "field:<locator>"
  method: "GET" | "POST";
  payloadKind: "xss-marker" | "sql-quote";
  outcome: "reflected-unescaped" | "script-executed" | "sql-error" | "escaped" | "no-reflection" | "skipped";
  status?: number | null; // HTTP status of the probe (absent when skipped)
  action?: string; // redacted URL the probe was sent to, without the payload (form action or page path)
  note?: string;
}
export interface InjectionData {
  mode: "read-only" | "full"; // POST forms are only tried in full mode
  requestsSent: number;
  results: InjectionResult[];
}

/** rate-limits (intrusive): N invalid attempts against login and similar forms. */
export interface RateLimitResult {
  pageId: string;
  url: string; // redacted form action
  attempts: number;
  statuses: (number | null)[];
  throttled: boolean;
  signal: "429" | "retry-after" | "captcha" | "lockout-message" | "slowdown" | null;
  firstThrottledAt: number | null; // 1-based attempt number
  formId?: string;
  login?: boolean; // a login-like form (one password field); otherwise selected by the user
  durationsMs?: number[]; // response time of each attempt
}
export interface RateLimitsData {
  attemptsPerForm: number;
  requestsSent: number;
  results: RateLimitResult[];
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

// ---------- a11y (page collector on discover, Phase 5) ----------
export interface A11yViolation {
  rule: string; // axe rule id, e.g. "image-alt"
  impact: "critical" | "serious" | "moderate" | "minor";
  help: string;
  helpUrl: string;
  nodes: number;
  targets: string[]; // first 5 selectors
}
export interface KeyboardResult {
  focusable: number;
  reached: number;
  unreachable: string[]; // first 10 selectors
  noVisibleFocus: string[]; // first 10 selectors
  trapped: string | null;
}
export interface A11yPage {
  pageId: string;
  url: string;
  violations: A11yViolation[];
  keyboard: KeyboardResult | null;
  error?: string;
}
export interface A11yData {
  tags: string[];
  pages: A11yPage[];
}

// ---------- performance (page collector on discover, Phase 5) ----------
export interface PerfMetrics {
  ttfbMs: number | null;
  domContentLoadedMs: number | null;
  loadMs: number | null;
  lcpMs: number | null;
  cls: number | null;
  transferBytes: number;
  requests: number;
}
export type PerfGrade = "good" | "needs-improvement" | "poor";
export interface PerfPage {
  pageId: string;
  url: string;
  metrics: PerfMetrics | null;
  grades: Partial<Record<keyof PerfMetrics, PerfGrade>>;
  error?: string;
}
export interface PerformanceData {
  pages: PerfPage[];
}

// ---------- responsive (site action, Phase 5) ----------
export type BrowserName = "chromium" | "firefox" | "webkit";
export interface DeviceSize {
  name: "phone" | "tablet" | "desktop";
  width: number;
  height: number;
}
export interface ResponsiveCell {
  pageId: string;
  url: string;
  browser: BrowserName;
  device: DeviceSize["name"];
  overflowPx: number;
  offenders: string[]; // first 3 selectors
  jsErrors: string[]; // first 5, redacted
  screenshot?: string; // run-relative
  error?: string;
}
export interface ResponsiveData {
  browsers: BrowserName[];
  skippedBrowsers: { browser: BrowserName; reason: string }[];
  devices: DeviceSize[];
  cells: ResponsiveCell[];
}

// ---------- visual (page collector on discover, Phase 5) ----------
export type VisualStatus = "baseline-created" | "unchanged" | "changed" | "size-changed" | "new-page" | "missing-page" | "error";
export interface VisualPage {
  key: string; // path + search
  pageId?: string;
  url: string;
  status: VisualStatus;
  diffRatio?: number;
  current?: string; // run-relative (actions/visual/shots/<file>)
  baseline?: string; // file name inside the baseline run's actions/visual/shots/
  diff?: string; // run-relative (actions/visual/diffs/<file>)
  error?: string;
}
export interface VisualData {
  baselineRunId: string | null;
  threshold: number;
  maxDiffRatio: number;
  pages: VisualPage[];
}

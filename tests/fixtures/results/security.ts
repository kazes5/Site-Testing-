// Phase 6 sample data: auth checks, IDOR, injection and rate limits, modelled on the fixture
// site's security ground truth (tests/fixtures/site.ts). Shaped like the API responses the
// backend will serve: GET /api/runs/<id>/actions/<actionId> → { actionId, summary, findings, data }.
import type { AuthChecksData, IdorData, InjectionData, RateLimitsData } from "../../../src/lib/actions/results";
import { finding, result, u } from "./common";

// ---------- auth-checks (passive) ----------

const authChecksData: AuthChecksData = {
  profile: "qa-demo",
  checked: 6,
  exposed: 1,
  results: [
    { url: u("/qa/app/reports"), kind: "page", loggedInStatus: 200, loggedOutStatus: 200, loggedOutRedirect: null, verdict: "exposed", note: "Same report table without the session" },
    { url: u("/qa/app/api/me"), kind: "api", loggedInStatus: 200, loggedOutStatus: 401, loggedOutRedirect: null, verdict: "protected" },
    { url: u("/qa/app/dashboard"), kind: "page", loggedInStatus: 200, loggedOutStatus: 302, loggedOutRedirect: u("/qa/app/login?next=%2Fqa%2Fapp%2Fdashboard"), verdict: "protected" },
    { url: u("/qa/app/orders/1001"), kind: "page", loggedInStatus: 200, loggedOutStatus: 302, loggedOutRedirect: u("/qa/app/login"), verdict: "protected" },
    { url: u("/qa/app/search"), kind: "page", loggedInStatus: 200, loggedOutStatus: 200, loggedOutRedirect: null, verdict: "public", note: "Also loaded on the anonymous crawl" },
    { url: u("/qa/app/api/notifications"), kind: "api", loggedInStatus: 200, loggedOutStatus: null, loggedOutRedirect: null, verdict: "error", note: "Request timed out after 15s" },
  ],
};

export const authChecksResult = result(
  "auth-checks",
  [
    finding("auth-checks", {
      ruleId: "auth-checks:exposed-when-logged-out",
      severity: "serious",
      title: "Page is available without logging in",
      description: "/qa/app/reports returned the same content without the login session.",
      recommendation: "Require a logged-in session for /qa/app/reports and redirect anonymous visitors to the login page.",
      url: u("/qa/app/reports"),
      evidence: { snippet: "GET /qa/app/reports (no session) → 200, 4.1 kB, same heading “Reports”" },
    }),
  ],
  authChecksData,
  { metrics: [{ label: "URLs checked", value: 6 }, { label: "Exposed", value: 1 }] }
);

// ---------- idor (intrusive) ----------

const idorData: IdorData = {
  profileA: "qa-demo",
  profileB: "qa-demo-b",
  checked: 4,
  leaked: 2,
  results: [
    { url: u("/qa/app/orders/1001"), ownerStatus: 200, otherStatus: 200, sameContent: true, verdict: "leaked" },
    { url: u("/qa/app/orders/1002"), ownerStatus: 200, otherStatus: 200, sameContent: true, verdict: "leaked" },
    { url: u("/qa/app/invoices/5001"), ownerStatus: 200, otherStatus: 403, sameContent: false, verdict: "isolated" },
    { url: u("/qa/app/profile?id=7f3c2a10-1b2c-4d5e-8f90-a1b2c3d4e5f6"), ownerStatus: 200, otherStatus: 200, sameContent: false, verdict: "inconclusive", note: "Different content, same length: may show B’s own profile" },
  ],
};

export const idorResult = result(
  "idor",
  ["1001", "1002"].map((id) =>
    finding("idor", {
      ruleId: "idor:cross-user-access",
      severity: "critical",
      title: "Another user can open this order",
      description: `User B (“qa-demo-b”) received user A’s content for /qa/app/orders/${id}.`,
      recommendation: "Check on the server that the logged-in user owns the order before returning it.",
      url: u(`/qa/app/orders/${id}`),
      evidence: { snippet: `GET /qa/app/orders/${id} as A → 200; as B → 200, same content` },
    })
  ),
  idorData,
  { metrics: [{ label: "Object URLs", value: 4 }, { label: "Leaked", value: 2 }] }
);

// ---------- injection (intrusive) ----------

const injectionData: InjectionData = {
  mode: "read-only",
  requestsSent: 9,
  results: [
    { pageId: "qa-app-echo", url: u("/qa/app/echo"), target: "param:msg", method: "GET", payloadKind: "xss-marker", outcome: "reflected-unescaped", note: "Marker rendered as an element" },
    { pageId: "qa-app-echo", url: u("/qa/app/echo"), target: "param:msg", method: "GET", payloadKind: "sql-quote", outcome: "no-reflection" },
    { pageId: "qa-app-search", url: u("/qa/app/search"), target: "field:role=searchbox[name=\"Search\"]", method: "GET", payloadKind: "xss-marker", outcome: "escaped" },
    { pageId: "qa-app-search", url: u("/qa/app/search"), target: "field:role=searchbox[name=\"Search\"]", method: "GET", payloadKind: "sql-quote", outcome: "no-reflection" },
    { pageId: "qa-sec-product", url: u("/qa/sec/product?id=1"), target: "param:id", method: "GET", payloadKind: "sql-quote", outcome: "sql-error", note: "“You have an error in your SQL syntax”" },
    { pageId: "qa-sec-product", url: u("/qa/sec/product?id=1"), target: "param:id", method: "GET", payloadKind: "xss-marker", outcome: "no-reflection" },
    { pageId: "qa-app-checkout", url: u("/qa/app/checkout"), target: "field:role=textbox[name=\"Address\"]", method: "POST", payloadKind: "xss-marker", outcome: "skipped", note: "POST form: read-only mode" },
  ],
};

export const injectionResult = result(
  "injection",
  [
    finding("injection", {
      ruleId: "injection:reflected-unescaped",
      severity: "serious",
      title: "Input is shown on the page without escaping",
      description: "The test marker sent in the msg parameter came back as HTML on /qa/app/echo.",
      recommendation: "HTML-escape user input before writing it into the page.",
      url: u("/qa/app/echo"),
      evidence: { snippet: "GET /qa/app/echo?msg=<b data-qa-inj=\"…\"> → marker present as an element" },
    }),
    finding("injection", {
      ruleId: "injection:sql-error",
      severity: "serious",
      title: "A single quote causes a database error",
      description: "Adding a quote to the id parameter on /qa/sec/product shows a SQL error message.",
      recommendation: "Use parameterised queries and show a generic error page.",
      url: u("/qa/sec/product?id=1"),
      evidence: { snippet: "GET /qa/sec/product?id=1' → 500, “You have an error in your SQL syntax”" },
    }),
  ],
  injectionData,
  { metrics: [{ label: "Requests sent", value: 9 }, { label: "Flagged", value: 2 }] }
);

// ---------- rate-limits (intrusive) ----------

const rateLimitsData: RateLimitsData = {
  attemptsPerForm: 10,
  requestsSent: 20,
  results: [
    { pageId: "qa-sec-login", url: u("/qa/sec/login"), attempts: 10, statuses: [401, 401, 401, 401, 401, 429, 429, 429, 429, 429], throttled: true, signal: "429", firstThrottledAt: 6 },
    { pageId: "qa-app-login", url: u("/qa/app/login"), attempts: 10, statuses: [200, 200, 200, 200, 200, 200, 200, 200, 200, 200], throttled: false, signal: null, firstThrottledAt: null },
  ],
};

export const rateLimitsResult = result(
  "rate-limits",
  [
    finding("rate-limits", {
      ruleId: "rate-limits:no-throttling",
      severity: "moderate",
      title: "Login form accepts unlimited attempts",
      description: "10 invalid login attempts on /qa/app/login were all answered normally: no 429, delay, captcha or lockout.",
      recommendation: "Limit failed login attempts per account and per IP (for example 5 per minute) and answer with 429.",
      url: u("/qa/app/login"),
      evidence: { snippet: "10 × POST /qa/app/login → 200 each" },
    }),
  ],
  rateLimitsData,
  { metrics: [{ label: "Forms", value: 2 }, { label: "Not throttled", value: 1 }] }
);

/** Every Phase 6 sample result by action id (headers comes from the Phase 2 samples). */
export const securityResults = {
  "auth-checks": authChecksResult,
  idor: idorResult,
  injection: injectionResult,
  "rate-limits": rateLimitsResult,
};

/** GET /api/actions entries for the four security actions (ids, options and labels as assumed by the frontend). */
export const phase6Catalog = [
  { id: "auth-checks", label: "Auth checks", description: "Requests every page and API URL seen while logged in again without the session; flags content that is still served.", category: "Security", kind: "site", risk: "passive", dependsOn: ["discover"], runsAfter: [], defaultOptions: {}, available: true, unavailableReason: null },
  { id: "idor", label: "IDOR (cross-user access)", description: "Replays user A’s object URLs (numeric or uuid ids) with a second login session; flags URLs where B gets A’s content.", category: "Security", kind: "site", risk: "intrusive", dependsOn: ["discover"], runsAfter: ["flows"], defaultOptions: { secondProfile: null, maxUrls: 50 }, available: true, unavailableReason: null },
  { id: "injection", label: "Injection & XSS", description: "Harmless XSS and SQL markers in URL parameters and form fields; flags unescaped reflection, SQL errors and 5xx.", category: "Security", kind: "site", risk: "intrusive", dependsOn: ["extract"], runsAfter: [], defaultOptions: { maxTargets: 30 }, available: true, unavailableReason: null },
  { id: "rate-limits", label: "Rate limits", description: "Sends N invalid login attempts per login-like form with dummy credentials; flags forms that never throttle.", category: "Security", kind: "site", risk: "intrusive", dependsOn: ["extract"], runsAfter: [], defaultOptions: { attempts: 10 }, available: true, unavailableReason: null },
];

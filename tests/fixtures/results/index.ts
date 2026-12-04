// Sample data for every Phase 2 result contract, shaped exactly like the responses of
// GET /api/runs/<id>/actions/<actionId>  →  { actionId, summary, findings, data }.
// Used by the dev preview page (/dev/results) and by the frontend screenshot script.
import type { RunState } from "../../../src/lib/runs/types";
import type { AppSettings } from "../../../src/lib/safety/settings";
import type { ActionResultResponse as ActionResult } from "../../../src/lib/actions/results";
import { SAMPLE_ORIGIN, SAMPLE_PAGES, SAMPLE_RUN_ID } from "./common";
import { smokeResult } from "./smoke";
import { linksResult } from "./links";
import { headersResult } from "./headers";
import { formValidationResult } from "./formValidation";
import { aiPlanResult, exportSuiteResult, reviewResult, runSuiteResult, samplePlan } from "./suite";

export { SAMPLE_ORIGIN, SAMPLE_PAGES, SAMPLE_RUN_ID, samplePlan };
export { smokeResult, linksResult, headersResult, formValidationResult, aiPlanResult, reviewResult, exportSuiteResult, runSuiteResult };

/** Every sample result by action id. */
export const sampleResults: Record<string, ActionResult> = {
  smoke: smokeResult,
  links: linksResult,
  "form-validation": formValidationResult,
  headers: headersResult,
  "ai-plan": aiPlanResult,
  review: reviewResult,
  "export-suite": exportSuiteResult,
  "run-suite": runSuiteResult,
};

const t = (min: number, sec = 0) => `2026-12-01T09:${String(30 + min).padStart(2, "0")}:${String(sec).padStart(2, "0")}.000Z`;

/** A finished run with every Phase 2 action (GET /api/runs/<id> → { run }). */
export const sampleRun: RunState = {
  version: 2,
  runId: SAMPLE_RUN_ID,
  url: SAMPLE_PAGES.qa,
  createdAt: t(0),
  startedAt: t(0, 1),
  finishedAt: t(6, 40),
  status: "completed",
  settings: { headless: true, maxPages: 20, maxDepth: 2, delayMs: 0, respectRobots: true },
  safety: {
    host: new URL(SAMPLE_ORIGIN).hostname,
    hostLabel: "production",
    interactiveMode: "read-only",
    intrusiveAllowed: false,
    optIns: { formSubmissions: false, intrusive: false },
    confirmedHost: null,
    attestedAt: t(0),
  },
  actions: [
    { id: "discover", label: "Discover pages", kind: "foundation", risk: "passive", autoIncluded: false, options: { useSitemap: false, maxPerTemplate: 5, sitemapMaxUrls: 500 }, status: "succeeded", startedAt: t(0, 1), finishedAt: t(1, 10), summary: { metrics: [{ label: "Pages", value: 11 }], findingCounts: { critical: 0, serious: 0, moderate: 0, minor: 0, info: 0 } } },
    { id: "extract", label: "Extract fields, buttons & actions", kind: "page-collector", risk: "passive", autoIncluded: false, options: {}, status: "succeeded", startedAt: t(0, 1), finishedAt: t(1, 10), summary: { metrics: [{ label: "Forms", value: 4 }], findingCounts: { critical: 0, serious: 0, moderate: 0, minor: 0, info: 0 } } },
    ...(["smoke", "headers", "links", "form-validation", "ai-plan", "review", "export-suite", "run-suite"] as const).map((id, i) => {
      const r = sampleResults[id];
      const labels: Record<string, string> = {
        smoke: "Smoke",
        headers: "Headers & cookies",
        links: "Link checks",
        "form-validation": "Form validation",
        "ai-plan": "AI-suggested test cases",
        review: "Review test cases",
        "export-suite": "Export Playwright suite",
        "run-suite": "Run exported suite",
      };
      return {
        id,
        label: labels[id],
        kind: (id === "smoke" || id === "headers" ? "page-collector" : id === "review" ? "gate" : "site") as RunState["actions"][number]["kind"],
        risk: (id === "form-validation" ? "interactive" : "passive") as RunState["actions"][number]["risk"],
        autoIncluded: false,
        options: {},
        status: "succeeded" as const,
        startedAt: t(1 + Math.floor(i / 2), 10),
        finishedAt: t(1 + Math.floor(i / 2), 50),
        summary: r.summary,
      };
    }),
  ],
};

/** The same run paused at the review gate. */
export const sampleRunAwaitingReview: RunState = {
  ...sampleRun,
  status: "awaiting_input",
  finishedAt: undefined,
  actions: sampleRun.actions.map((a) =>
    a.id === "review"
      ? { ...a, status: "awaiting_input", finishedAt: undefined, summary: undefined }
      : a.id === "export-suite" || a.id === "run-suite"
        ? { ...a, status: "pending", startedAt: undefined, finishedAt: undefined, summary: undefined }
        : a
  ),
};

/** GET /api/actions as it will look once Phases 0–2 are registered (ai-plan unavailable: no API key). */
export const sampleCatalog = {
  actions: [
    { id: "discover", label: "Discover pages", description: "robots.txt, sitemap.xml and a rendered crawl of every same-site link, with URL templates to keep large sites manageable.", category: "Mapping", kind: "foundation", risk: "passive", dependsOn: [], runsAfter: [], defaultOptions: { useSitemap: true, maxPerTemplate: 5, sitemapMaxUrls: 500 }, available: true, unavailableReason: null },
    { id: "extract", label: "Extract fields, buttons & actions", description: "Forms (action, method), fields with labels and constraints, links and buttons with robust locators.", category: "Mapping", kind: "page-collector", risk: "passive", dependsOn: ["discover"], runsAfter: [], defaultOptions: {}, available: true, unavailableReason: null },
    { id: "smoke", label: "Smoke", description: "Every page loads with no 4xx/5xx, no console or uncaught JS errors and no failed sub-resources.", category: "Functional", kind: "page-collector", risk: "passive", dependsOn: ["discover"], runsAfter: [], defaultOptions: { failOnConsoleErrors: true, ignoreThirdParty: false }, available: true, unavailableReason: null },
    { id: "links", label: "Link checks", description: "Internal (and optionally external) links resolve; broken links, redirect chains and https→http downgrades with the pages they appear on.", category: "Functional", kind: "site", risk: "passive", dependsOn: ["discover", "extract"], runsAfter: [], defaultOptions: { checkExternal: false, maxExternal: 100, concurrency: 4 }, available: true, unavailableReason: null },
    { id: "form-validation", label: "Form validation", description: "Empty submit, required fields, wrong formats and boundary values per form; checks an error is shown and nothing is sent.", category: "Functional", kind: "site", risk: "interactive", dependsOn: ["extract"], runsAfter: [], defaultOptions: { maxFormsPerPage: 5, boundaryCases: true }, available: true, unavailableReason: null },
    { id: "headers", label: "Headers & cookies", description: "HTTPS, HSTS, CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy and cookie flags.", category: "Security", kind: "page-collector", risk: "passive", dependsOn: ["discover"], runsAfter: [], defaultOptions: {}, available: true, unavailableReason: null },
    { id: "ai-plan", label: "AI-suggested test cases", description: "The model looks at each page's screenshot and elements and suggests test cases.", category: "Suite", kind: "site", risk: "passive", dependsOn: ["discover"], runsAfter: [], defaultOptions: { maxPages: 10 }, available: false, unavailableReason: "Set ANTHROPIC_API_KEY or OPENROUTER_API_KEY in .env.local" },
    { id: "review", label: "Review test cases", description: "Pauses the run so you can edit and approve the suggested test cases.", category: "Suite", kind: "gate", risk: "passive", dependsOn: ["ai-plan"], runsAfter: [], defaultOptions: {}, available: true, unavailableReason: null },
    { id: "export-suite", label: "Export Playwright suite", description: "Compiles every generated test into a runnable Playwright project, downloadable as a zip.", category: "Suite", kind: "site", risk: "passive", dependsOn: ["discover"], runsAfter: ["smoke", "links", "form-validation", "headers", "review"], defaultOptions: {}, available: true, unavailableReason: null },
    { id: "run-suite", label: "Run exported suite", description: "Runs the exported suite with npx playwright test to prove it passes outside the app.", category: "Suite", kind: "site", risk: "passive", dependsOn: ["export-suite"], runsAfter: [], defaultOptions: { workers: 2, retries: 0 }, available: true, unavailableReason: null },
  ],
};

/** GET /api/settings */
export const sampleSettings: AppSettings = {
  hostLabels: { "staging.example.com": "staging", "demo.example.com": "demo", "www.example.com": "production" },
  denylistExtra: ["unsubscribe", "close account"],
  allowlistExtra: ["remove filter"],
};

// ---------- Phase 4 ----------
export { sampleAuthProfiles, sampleFlowGraph, flowsResult, flowTestsResult, negativePathsResult, fuzzResult, phase4Catalog, APP_PAGES } from "./flows";

// ---------- Phase 6 ----------
export { authChecksResult, idorResult, injectionResult, rateLimitsResult, securityResults, phase6Catalog } from "./security";

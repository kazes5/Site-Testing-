import type { AiPlanData, ReviewData, RunSuiteData, SuiteData } from "../../../src/lib/actions/results";
import type { TestPlan } from "../../../src/lib/types";
import type { StepResult, TestRecord } from "../../../src/lib/steps/types";
import type { ActionResultResponse as ActionResult } from "../../../src/lib/actions/results";
import { SAMPLE_PAGES, SAMPLE_RUN_ID, fakeId, finding, result, testCounts } from "./common";
import { smokeResult } from "./smoke";
import { formValidationResult } from "./formValidation";

// ---------- ai-plan ----------

export const samplePlan: TestPlan = {
  runId: SAMPLE_RUN_ID,
  generatedAt: "2026-12-01T09:31:12.000Z",
  pages: [
    {
      pageId: "qa-signup",
      url: SAMPLE_PAGES["qa-signup"],
      components: [
        {
          name: "Signup form",
          description: "Email, password, age, postcode and nickname with a Create account button",
          testCases: [
            {
              id: "tc-signup-1",
              description: "Shows an error when the email is missing",
              type: "functional",
              steps: ["Leave Email empty", "Fill Password with a valid value", "Click Create account"],
              expectedResult: "Email is marked invalid and the page does not navigate",
              priority: "high",
              included: true,
            },
            {
              id: "tc-signup-2",
              description: "Rejects a password shorter than 8 characters",
              type: "functional",
              steps: ["Fill Email", "Fill Password with 7 characters", "Click Create account"],
              expectedResult: "Password is marked invalid",
              priority: "high",
              included: true,
            },
            {
              id: "tc-signup-3",
              description: "Age only accepts 18–120",
              type: "functional",
              steps: ["Fill Age with 17", "Click Create account"],
              expectedResult: "Age is marked invalid",
              priority: "medium",
              included: true,
            },
            {
              id: "tc-signup-4",
              description: "Signup form matches the visual baseline",
              type: "visual",
              steps: ["Open /qa/signup", "Take a screenshot of the form"],
              expectedResult: "No visual difference from the baseline",
              priority: "low",
              included: false,
            },
          ],
        },
        {
          name: "Navigation",
          description: "Top navigation with links to every QA page",
          testCases: [
            {
              id: "tc-nav-1",
              description: "Every navigation link opens a page without errors",
              type: "functional",
              steps: ["Click each link in the navigation bar"],
              expectedResult: "Each page loads with status 200",
              priority: "medium",
              included: true,
            },
          ],
        },
      ],
    },
    {
      pageId: "qa-signup-js",
      url: SAMPLE_PAGES["qa-signup-js"],
      components: [
        {
          name: "Join form (JavaScript validation)",
          description: "Single email field validated by a script",
          testCases: [
            {
              id: "tc-js-1",
              description: "Shows “Email is required” when submitted empty",
              type: "functional",
              steps: ["Click Join"],
              expectedResult: "An alert with “Email is required” appears and the field has aria-invalid=true",
              priority: "high",
              included: true,
            },
            {
              id: "tc-js-2",
              description: "Shows “Enter a valid email” for a malformed address",
              type: "functional",
              steps: ["Fill Email with “not-an-email”", "Click Join"],
              expectedResult: "An alert with “Enter a valid email” appears",
              priority: "medium",
              included: true,
            },
          ],
        },
      ],
    },
    {
      pageId: "qa-account",
      url: SAMPLE_PAGES["qa-account"],
      components: [],
      error: "Analysis failed: 529 Overloaded (retried 3 times)",
    },
  ],
};

const totalCases = samplePlan.pages.reduce((a, p) => a + p.components.reduce((b, c) => b + c.testCases.length, 0), 0);

export const aiPlanResult: ActionResult<AiPlanData> = result(
  "ai-plan",
  [
    finding("ai-plan", {
      ruleId: "ai-plan:analysis-failed",
      severity: "info",
      title: "AI analysis failed for a page",
      description: "The model could not analyse /qa/account (529 Overloaded), so no test cases were suggested for it.",
      recommendation: "Re-run the action later, or write the test cases for this page by hand.",
      url: SAMPLE_PAGES["qa-account"],
      pageId: "qa-account",
    }),
  ],
  { provider: "anthropic", model: "claude-sonnet-4-5", plan: samplePlan },
  {
    metrics: [
      { label: "Test cases suggested", value: totalCases },
      { label: "Pages analysed", value: 2 },
      { label: "Pages failed", value: 1, tone: "warn" },
    ],
  }
);

// ---------- review ----------

// As approved: the user also unticked the "Age" case.
const approvedPlan: TestPlan = {
  ...samplePlan,
  pages: samplePlan.pages.map((p) => ({
    ...p,
    components: p.components.map((c) => ({
      ...c,
      testCases: c.testCases.map((tc) => (tc.id === "tc-signup-3" ? { ...tc, included: false } : tc)),
    })),
  })),
};
const approvedCount = approvedPlan.pages.reduce(
  (a, p) => a + p.components.reduce((b, c) => b + c.testCases.filter((t) => t.included).length, 0),
  0
);

export const reviewResult: ActionResult<ReviewData> = result(
  "review",
  [],
  { plan: approvedPlan, approvedCount },
  { metrics: [{ label: "Approved test cases", value: approvedCount }] }
);

// ---------- export-suite ----------

const smokeTests = smokeResult.data.tests.length;
const formTests = formValidationResult.data.tests.length;

export const exportSuiteResult: ActionResult<SuiteData> = result(
  "export-suite",
  [],
  {
    dir: "suite",
    zip: "suite/suite.zip",
    files: [
      { path: "suite/tests/smoke.spec.ts", tests: smokeTests },
      { path: "suite/tests/form-validation.spec.ts", tests: formTests },
      { path: "suite/tests/ai-cases.spec.ts", tests: approvedCount },
      { path: "suite/fixtures.ts", tests: 0 },
      { path: "suite/playwright.config.ts", tests: 0 },
      { path: "suite/package.json", tests: 0 },
      { path: "suite/README.md", tests: 0 },
    ],
    testCount: smokeTests + formTests + approvedCount,
    sources: { smoke: smokeTests, "form-validation": formTests, review: approvedCount },
  },
  {
    metrics: [
      { label: "Tests exported", value: smokeTests + formTests + approvedCount },
      { label: "Spec files", value: 3 },
    ],
  }
);

// ---------- run-suite ----------

/** The exported suite run in plain Playwright: the same outcomes as in-app, plus the AI cases. */
function rerun(r: TestRecord): TestRecord {
  return {
    ...r,
    durationMs: r.durationMs + 650,
    screenshot: r.status === "failed" ? `suite/test-results/${r.id}/test-failed-1.png` : undefined,
  };
}

const aiRecords: TestRecord[] = approvedPlan.pages.flatMap((p) =>
  p.components.flatMap((c) =>
    c.testCases
      .filter((tc) => tc.included)
      .map((tc): TestRecord => {
        const steps: StepResult[] = tc.steps.map((s, index) => ({ index, op: index === 0 ? "goto" : "click", title: s, status: "passed", durationMs: 200 + index * 40 }));
        return {
          id: fakeId("review", tc.id),
          actionId: "review",
          title: `${c.name}: ${tc.description}`,
          pageId: p.pageId,
          pageUrl: p.url,
          status: "passed",
          durationMs: steps.reduce((a, s) => a + s.durationMs, 0) + 900,
          steps,
        };
      })
  )
);
// One AI case fails in CI-style runs: a realistic flaky expectation.
aiRecords[3] = {
  ...aiRecords[3],
  status: "failed",
  error: "Timed out 5000ms waiting for expect(locator).toHaveText(\"Email is required\")\n  Locator: role=alert\n  Received: \"\"",
  screenshot: `suite/test-results/${aiRecords[3].id}/test-failed-1.png`,
  steps: aiRecords[3].steps.map((s, i, all) =>
    i === all.length - 1 ? { ...s, status: "failed", error: "expect(role=alert).toHaveText(\"Email is required\") timed out" } : s
  ),
};

const suiteRecords = [...smokeResult.data.records, ...formValidationResult.data.records].map(rerun).concat(aiRecords);
const stats = { ...testCounts(suiteRecords), durationMs: suiteRecords.reduce((a, r) => a + r.durationMs, 0) };

export const runSuiteResult: ActionResult<RunSuiteData> = result(
  "run-suite",
  [
    finding("run-suite", {
      ruleId: "run-suite:tests-failed",
      severity: "moderate",
      title: `${stats.failed} exported tests failed in plain Playwright`,
      description: "The exported suite was run with npx playwright test. Failing tests point either to site problems (see the other findings) or to tests that need adjusting.",
      recommendation: "Open the failing tests below; fix the site issues, or untick unreliable AI cases in the review step and export again.",
      occurrences: stats.failed,
    }),
  ],
  { records: suiteRecords, stats },
  {
    metrics: [
      { label: "Passed", value: stats.passed, tone: "good" },
      { label: "Failed", value: stats.failed, tone: "bad" },
      { label: "Duration", value: `${Math.round(stats.durationMs / 1000)}s` },
    ],
    tests: testCounts(suiteRecords),
  }
);

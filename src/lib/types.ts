export type ElementKind = "link" | "button" | "input" | "form" | "select" | "other";

export interface ElementRecord {
  kind: ElementKind;
  text: string | null;
  locator: string; // Playwright locator string, e.g. role=button[name="Sign up"]
  inputType?: string;
}

export interface PageRecord {
  id: string;
  url: string;
  title: string;
  status: number;
  screenshotPath: string;
  depth: number;
  elements: ElementRecord[];
  links: string[];
}

export interface Sitemap {
  runId: string;
  seedUrl: string;
  crawledAt: string;
  pages: PageRecord[];
}

export interface TestCase {
  id: string;
  description: string;
  type: "functional" | "visual";
  steps: string[];
  expectedResult: string;
  priority: "high" | "medium" | "low";
  included: boolean;
}

export interface ComponentPlan {
  name: string;
  description: string;
  testCases: TestCase[];
}

export interface PagePlan {
  pageId: string;
  url: string;
  components: ComponentPlan[];
  error?: string; // set when the Claude analysis call failed for this page
}

export interface TestPlan {
  runId: string;
  generatedAt: string;
  pages: PagePlan[];
}

// Enriched per-test-case result, built by /api/run-tests correlating Playwright's JSON
// report back against the run's test-plan.json (matched via a @<tc.id> tag embedded in
// each generated test) — gives the results view full page/component/priority context
// instead of a bare pass/fail title, plus a drill-down error and screenshot on failure.
export interface TestResult {
  id: string;
  pageId: string;
  pageUrl: string;
  componentName: string;
  description: string;
  type: "functional" | "visual";
  priority: "high" | "medium" | "low";
  status: "passed" | "failed" | "timedOut" | "skipped" | "interrupted";
  duration: number;
  errorMessage?: string;
  screenshotPath?: string; // relative to the run folder; serve via /api/runs/<runId>/files/<path>
  steps: { title: string; status: "passed" | "failed"; errorMessage?: string }[];
}

// SSE event shapes sent from /api/explore to the browser
export type ExploreEvent =
  | { type: "run_started"; runId: string }
  | { type: "page_found"; url: string; depth: number }
  | { type: "cookie_banner_dismissed"; url: string }
  | { type: "page_captured"; page: PageRecord }
  | { type: "error"; url: string; message: string }
  | { type: "done"; sitemap: Sitemap };

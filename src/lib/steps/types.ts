// The step format (PLAN.md §5.3): every generated test is data. The in-app interpreter runs
// it live (src/lib/steps/interpreter.ts) and the compiler turns the same steps into a
// Playwright spec (src/lib/steps/compiler.ts), so what the app reports and what CI runs
// never drift apart.
//
// Locators are Playwright selector strings, used as page.locator(locator):
//   role=button[name="Send message"], #email, input[name="q"], form >> nth=0 >> [type=submit]

export type Step =
  | { op: "goto"; url: string }
  | { op: "click"; locator: string }
  | { op: "fill"; locator: string; value: string }
  | { op: "select"; locator: string; value: string } // option label
  | { op: "check"; locator: string }
  | { op: "press"; locator: string; key: string }
  /** Click a form's submit control. The interpreter wraps it in RequestGuard.allowSubmissions() when the run allows submissions. */
  | { op: "submit"; locator: string }
  | { op: "back" }
  | { op: "reload" }
  | { op: "clearCookies" }
  | { op: "waitForLoad" }
  /** Current URL path matches a URL template ("/product/:id") or an exact path. */
  | { op: "expectUrl"; template: string }
  /** The main document of the last navigation returned a status <= max. */
  | { op: "expectStatus"; max: number }
  | { op: "expectVisible"; locator: string }
  | { op: "expectHidden"; locator: string }
  | { op: "expectText"; locator: string; text: string }
  /** No console errors or uncaught page errors since the last goto. */
  | { op: "expectNoConsoleErrors" }
  /** No sub-resource request failed or returned >= 400 since the last goto. */
  | { op: "expectNoFailedRequests" }
  /** The field is invalid: !validity.valid, aria-invalid="true", or a visible error/alert near it. */
  | { op: "expectInvalid"; locator: string }
  /** The URL is unchanged since the last goto (an invalid submit must not navigate). */
  | { op: "expectNoNavigation" }
  /** No request matching method + URL substring was sent since the last goto. */
  | { op: "expectNoRequest"; method: string; urlPattern: string }
  | { op: "screenshot"; name: string };

export type StepOp = Step["op"];

export interface GeneratedTest {
  id: string; // stable: hash of actionId + page + case, so results line up across runs
  actionId: string;
  title: string;
  description?: string;
  pageId?: string;
  pageUrl?: string;
  tags: string[]; // e.g. ["smoke"], ["form-validation", "required-blank"]
  steps: Step[];
}

export interface StepResult {
  index: number;
  op: StepOp;
  title: string; // human-readable, e.g. 'Fill "Email" with ""'
  status: "passed" | "failed" | "skipped";
  error?: string;
  durationMs: number;
}

export interface TestRecord {
  id: string; // GeneratedTest.id
  actionId: string;
  title: string;
  pageId?: string;
  pageUrl?: string;
  status: "passed" | "failed" | "skipped";
  durationMs: number;
  steps: StepResult[];
  error?: string;
  screenshot?: string; // relative to the run folder, served by /api/runs/<runId>/files/
}

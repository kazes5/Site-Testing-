import type { FormCase, FormValidationData, FormValidationForm } from "../../../src/lib/actions/results";
import type { GeneratedTest, Step, StepResult, TestRecord } from "../../../src/lib/steps/types";
import type { ActionResultResponse as ActionResult } from "../../../src/lib/actions/results";
import { SAMPLE_PAGES, SamplePageId, fakeId, finding, result, testCounts } from "./common";

type CaseSpec = Omit<FormCase, "id" | "passed"> & { locator?: string };

interface FormSpec {
  pageId: SamplePageId;
  formId: string;
  submit: string;
  cases: CaseSpec[];
  skippedReason?: string;
}

const SKIP_VALID = "Valid submit skipped: interactive actions are read-only on this host (production).";

const specs: FormSpec[] = [
  {
    pageId: "qa-signup",
    formId: "signup",
    submit: 'role=button[name="Create account"]',
    cases: [
      { kind: "empty-submit", expected: "Submitting the empty form shows errors and does not navigate", outcome: "error-shown" },
      { kind: "required-blank", field: "Email", locator: "#su-email", value: "", expected: "“Email” is required", outcome: "error-shown" },
      { kind: "required-blank", field: "Password", locator: "#su-pw", value: "", expected: "“Password” is required", outcome: "error-shown" },
      { kind: "bad-format", field: "Email", locator: "#su-email", value: "not-an-email", expected: "“Email” rejects a malformed address", outcome: "error-shown" },
      { kind: "too-short", field: "Password", locator: "#su-pw", value: "[redacted, 7 characters]", expected: "“Password” rejects 7 characters (minlength 8)", outcome: "error-shown" },
      {
        kind: "too-long",
        field: "Nickname",
        locator: "#su-nick",
        value: "abcdefghijklm",
        expected: "“Nickname” limits input to 12 characters",
        outcome: "error-shown",
        note: "The browser truncated the value to 12 characters (maxlength).",
      },
      { kind: "below-min", field: "Age", locator: "#su-age", value: "17", expected: "“Age” rejects 17 (min 18)", outcome: "error-shown" },
      { kind: "above-max", field: "Age", locator: "#su-age", value: "121", expected: "“Age” rejects 121 (max 120)", outcome: "error-shown" },
      { kind: "bad-format", field: "Postcode", locator: "#su-zip", value: "abcde", expected: "“Postcode” rejects a value not matching [0-9]{5}", outcome: "error-shown" },
      { kind: "valid-submit", expected: "A valid submission is accepted", outcome: "skipped", note: SKIP_VALID },
    ],
  },
  {
    pageId: "qa-signup-js",
    formId: "signup-js",
    submit: 'role=button[name="Join"]',
    cases: [
      { kind: "empty-submit", expected: "Submitting the empty form shows errors and does not navigate", outcome: "error-shown", note: "aria-invalid + role=alert “Email is required”" },
      { kind: "required-blank", field: "Email", locator: "#js-email", value: "", expected: "“Email” is required", outcome: "error-shown" },
      { kind: "bad-format", field: "Email", locator: "#js-email", value: "not-an-email", expected: "“Email” rejects a malformed address", outcome: "error-shown", note: "role=alert “Enter a valid email”" },
      { kind: "valid-submit", expected: "A valid submission is accepted", outcome: "skipped", note: SKIP_VALID },
    ],
  },
  {
    pageId: "qa-signup-novalidate",
    formId: "signup-nv",
    submit: 'role=button[name="Register"]',
    cases: [
      { kind: "empty-submit", expected: "Submitting the empty form shows errors and does not navigate", outcome: "blocked-request", note: "The browser sent POST /qa/signup-novalidate; the request guard aborted it." },
      { kind: "required-blank", field: "Email", locator: "#nv-email", value: "", expected: "“Email” is required", outcome: "blocked-request" },
      { kind: "required-blank", field: "Name", locator: "#nv-name", value: "", expected: "“Name” is required", outcome: "blocked-request" },
      { kind: "bad-format", field: "Email", locator: "#nv-email", value: "not-an-email", expected: "“Email” rejects a malformed address", outcome: "no-error", note: "No error shown; the submit was blocked by the request guard before it left the browser." },
      { kind: "valid-submit", expected: "A valid submission is accepted", outcome: "skipped", note: SKIP_VALID },
    ],
  },
  {
    pageId: "qa-account",
    formId: "delete-account",
    submit: 'role=button[name="Delete account"]',
    cases: [],
    skippedReason: "Submit button “Delete account” matches the dangerous-action list (delete). The form was not touched.",
  },
];

const PASSING = new Set(["error-shown", "accepted"]);

const forms: FormValidationForm[] = specs.map((s) => ({
  pageId: s.pageId,
  url: SAMPLE_PAGES[s.pageId],
  formId: s.formId,
  action: `${new URL(SAMPLE_PAGES[s.pageId]).origin}${s.pageId === "qa-account" ? "/qa/account/delete" : new URL(SAMPLE_PAGES[s.pageId]).pathname}`,
  method: "POST",
  skippedReason: s.skippedReason,
  cases: s.cases.map(({ locator: _locator, ...c }, i) => ({
    ...c,
    id: `${s.formId}-${i + 1}-${c.kind}`,
    passed: PASSING.has(c.outcome),
  })),
}));

function stepsFor(s: FormSpec, c: CaseSpec): Step[] {
  const url = SAMPLE_PAGES[s.pageId];
  const steps: Step[] = [{ op: "goto", url }];
  if (c.locator && c.kind !== "required-blank") steps.push({ op: "fill", locator: c.locator, value: c.value ?? "" });
  if (c.locator && c.kind === "required-blank") steps.push({ op: "fill", locator: c.locator, value: "" });
  steps.push({ op: "submit", locator: s.submit });
  steps.push({ op: "expectInvalid", locator: c.locator ?? `#${s.formId} :invalid` });
  steps.push({ op: "expectNoNavigation" });
  steps.push({ op: "expectNoRequest", method: "POST", urlPattern: new URL(url).pathname });
  return steps;
}

const tests: GeneratedTest[] = [];
const records: TestRecord[] = [];

for (const s of specs) {
  s.cases.forEach((c, i) => {
    const id = fakeId("form-validation", s.pageId, s.formId, String(i), c.kind);
    const title = `${s.formId}: ${c.expected}`;
    const steps = stepsFor(s, c);
    tests.push({
      id,
      actionId: "form-validation",
      title,
      pageId: s.pageId,
      pageUrl: SAMPLE_PAGES[s.pageId],
      tags: ["form-validation", c.kind],
      steps,
    });
    const skipped = c.outcome === "skipped";
    const failed = !skipped && !PASSING.has(c.outcome);
    const results: StepResult[] = steps.map((st, index) => {
      const title =
        st.op === "goto"
          ? `Go to ${st.url}`
          : st.op === "fill"
            ? `Fill “${c.field}” with “${c.value ?? ""}”`
            : st.op === "submit"
              ? "Submit the form"
              : st.op === "expectInvalid"
                ? `“${c.field ?? "form"}” is marked invalid`
                : st.op === "expectNoNavigation"
                  ? "The page did not navigate"
                  : "No POST request was sent";
      if (skipped) return { index, op: st.op, title, status: "skipped", durationMs: 0 };
      if (failed && st.op === "expectInvalid") {
        return {
          index,
          op: st.op,
          title,
          status: "failed",
          error: `Expected ${c.field ? `“${c.field}”` : "a field"} to be invalid, but validity.valid is true, aria-invalid is not set and no error text is visible.`,
          durationMs: 3,
        };
      }
      if (failed && index > steps.findIndex((x) => x.op === "expectInvalid")) return { index, op: st.op, title, status: "skipped", durationMs: 0 };
      return { index, op: st.op, title, status: "passed", durationMs: st.op === "goto" ? 380 : st.op === "submit" ? 120 : 4 };
    });
    const failedStep = results.find((r) => r.status === "failed");
    records.push({
      id,
      actionId: "form-validation",
      title,
      pageId: s.pageId,
      pageUrl: SAMPLE_PAGES[s.pageId],
      status: skipped ? "skipped" : failed ? "failed" : "passed",
      durationMs: results.reduce((a, r) => a + r.durationMs, 0),
      steps: results,
      error: failedStep?.error,
      screenshot: failed ? `actions/form-validation/failures/${s.formId}-${i + 1}.png` : undefined,
    });
  });
}

const findings = [
  finding("form-validation", {
    ruleId: "form-validation:missing-validation",
    severity: "serious",
    title: "Form submits without validating required fields",
    description:
      "The signup form (#signup-nv) has required fields but disables browser validation (novalidate) and has no script validation. Empty and malformed input is sent to the server; in read-only mode the request guard blocked 4 such submits.",
    recommendation: "Remove novalidate, or add client-side validation that marks invalid fields (aria-invalid) and shows an error message. Always validate on the server too.",
    url: SAMPLE_PAGES["qa-signup-novalidate"],
    pageId: "qa-signup-novalidate",
    locator: "#signup-nv",
    occurrences: 4,
    evidence: { screenshot: "actions/form-validation/failures/signup-nv-1.png", request: { method: "POST", url: "/qa/signup-novalidate", blocked: true } },
  }),
  finding("form-validation", {
    ruleId: "form-validation:no-error-message",
    severity: "moderate",
    title: "No error shown for a malformed email",
    description: "Typing “not-an-email” into Email and submitting showed no error message and did not mark the field invalid.",
    recommendation: "Show a visible message next to the field and set aria-invalid=\"true\" so screen readers announce it.",
    url: SAMPLE_PAGES["qa-signup-novalidate"],
    pageId: "qa-signup-novalidate",
    locator: "#nv-email",
  }),
  finding("form-validation", {
    ruleId: "form-validation:dangerous-skipped",
    severity: "info",
    title: "Form skipped: dangerous action",
    description: "The “Delete account” form was not tested because its submit button matches the dangerous-action list.",
    recommendation: "Nothing to fix. To test it, run against a staging or demo host and add an allowlist term in Settings.",
    url: SAMPLE_PAGES["qa-account"],
    pageId: "qa-account",
    locator: "#delete-account",
  }),
];

const data: FormValidationData = {
  mode: "read-only",
  forms,
  tests,
  records,
  mutatingRequestsSent: 0,
  blockedRequests: 4,
};

export const formValidationResult: ActionResult<FormValidationData> = result("form-validation", findings, data, {
  metrics: [
    { label: "Forms tested", value: forms.filter((f) => !f.skippedReason).length },
    { label: "Cases failing", value: records.filter((r) => r.status === "failed").length, tone: "bad" },
    { label: "Mode", value: "read-only" },
    { label: "Requests blocked", value: 4, tone: "warn" },
  ],
  tests: testCounts(records),
});

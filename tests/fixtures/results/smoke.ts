import type { SmokeData, SmokePage } from "../../../src/lib/actions/results";
import type { GeneratedTest, StepResult, TestRecord } from "../../../src/lib/steps/types";
import type { ActionResultResponse as ActionResult } from "../../../src/lib/actions/results";
import { SAMPLE_PAGES, SamplePageId, fakeId, finding, result, testCounts, u } from "./common";

const ok = (pageId: SamplePageId): SmokePage => ({
  pageId,
  url: SAMPLE_PAGES[pageId],
  status: 200,
  consoleErrors: [],
  pageErrors: [],
  failedRequests: [],
  mixedContent: [],
  passed: true,
});

const pages: SmokePage[] = [
  ok("qa"),
  ok("qa-broken-links"),
  {
    pageId: "qa-console",
    url: SAMPLE_PAGES["qa-console"],
    status: 200,
    consoleErrors: [
      "boom",
      "Failed to load resource: the server responded with a status of 404 (Not Found)",
      "Failed to load resource: the server responded with a status of 500 (Internal Server Error)",
    ],
    pageErrors: ["Error: uncaught kaboom\n    at http://127.0.0.1:4173/qa/console:3:61"],
    failedRequests: [
      { url: u("/qa/missing.png"), status: 404, resourceType: "image" },
      { url: u("/qa/api/fail"), status: 500, resourceType: "fetch" },
    ],
    mixedContent: [],
    passed: false,
  },
  ok("qa-signup"),
  ok("qa-signup-js"),
  ok("qa-signup-novalidate"),
  ok("qa-account"),
  ok("qa-secure-headers"),
  ok("qa-target"),
  {
    pageId: "qa-server-error",
    url: SAMPLE_PAGES["qa-server-error"],
    status: 500,
    consoleErrors: ["Failed to load resource: the server responded with a status of 500 (Internal Server Error)"],
    pageErrors: [],
    failedRequests: [],
    mixedContent: [],
    passed: false,
  },
  {
    pageId: "qa-missing",
    url: SAMPLE_PAGES["qa-missing"],
    status: 404,
    consoleErrors: ["Failed to load resource: the server responded with a status of 404 (Not Found)"],
    pageErrors: [],
    failedRequests: [
      { url: "http://insecure-cdn.example.net/track.js", status: null, error: "net::ERR_BLOCKED_BY_CLIENT", resourceType: "script" },
    ],
    mixedContent: [],
    passed: false,
  },
];

const tests: GeneratedTest[] = pages.map((p) => ({
  id: fakeId("smoke", p.pageId),
  actionId: "smoke",
  title: `Smoke: ${new URL(p.url).pathname} loads cleanly`,
  pageId: p.pageId,
  pageUrl: p.url,
  tags: ["smoke"],
  steps: [
    { op: "goto", url: p.url },
    { op: "expectStatus", max: 399 },
    { op: "expectNoConsoleErrors" },
    { op: "expectNoFailedRequests" },
  ],
}));

function stepResults(p: SmokePage): StepResult[] {
  const statusOk = p.status < 400;
  const consoleOk = p.consoleErrors.length === 0 && p.pageErrors.length === 0;
  const requestsOk = p.failedRequests.length === 0;
  const steps: StepResult[] = [
    { index: 0, op: "goto", title: `Go to ${p.url}`, status: "passed", durationMs: 412 },
    {
      index: 1,
      op: "expectStatus",
      title: "Main document status is at most 399",
      status: statusOk ? "passed" : "failed",
      error: statusOk ? undefined : `Expected status <= 399, got ${p.status}`,
      durationMs: 1,
    },
  ];
  if (!statusOk) {
    steps.push({ index: 2, op: "expectNoConsoleErrors", title: "No console errors or uncaught exceptions", status: "skipped", durationMs: 0 });
    steps.push({ index: 3, op: "expectNoFailedRequests", title: "No failed sub-resource requests", status: "skipped", durationMs: 0 });
    return steps;
  }
  steps.push({
    index: 2,
    op: "expectNoConsoleErrors",
    title: "No console errors or uncaught exceptions",
    status: consoleOk ? "passed" : "failed",
    error: consoleOk ? undefined : `${p.consoleErrors.length} console error(s) and ${p.pageErrors.length} uncaught exception(s):\n- ${[...p.pageErrors, ...p.consoleErrors].slice(0, 3).join("\n- ")}`,
    durationMs: 2,
  });
  steps.push({
    index: 3,
    op: "expectNoFailedRequests",
    title: "No failed sub-resource requests",
    status: consoleOk ? (requestsOk ? "passed" : "failed") : "skipped",
    durationMs: consoleOk ? 1 : 0,
  });
  return steps;
}

const records: TestRecord[] = pages.map((p, i) => {
  const steps = stepResults(p);
  const failed = steps.find((s) => s.status === "failed");
  return {
    id: tests[i].id,
    actionId: "smoke",
    title: tests[i].title,
    pageId: p.pageId,
    pageUrl: p.url,
    status: failed ? "failed" : "passed",
    durationMs: steps.reduce((a, s) => a + s.durationMs, 0),
    steps,
    error: failed?.error,
    screenshot: failed ? `actions/smoke/failures/${p.pageId}.png` : undefined,
  };
});

const findings = [
  finding("smoke", {
    ruleId: "smoke:http-5xx",
    severity: "serious",
    title: "Page returns HTTP 500",
    description: "The main document of /qa/server-error answered with status 500 (Internal Server Error). Every visitor sees an error page.",
    recommendation: "Check the server logs for this route and fix the exception, or return a 404/410 if the page was removed on purpose.",
    url: SAMPLE_PAGES["qa-server-error"],
    pageId: "qa-server-error",
    evidence: { value: 500, screenshot: "screenshots/qa-server-error.png" },
  }),
  finding("smoke", {
    ruleId: "smoke:http-4xx",
    severity: "serious",
    title: "Page returns HTTP 404",
    description: "/qa/missing is linked from the site but answers with 404 (Not Found).",
    recommendation: "Restore the page, redirect it (301) to its replacement, or remove the links pointing to it.",
    url: SAMPLE_PAGES["qa-missing"],
    pageId: "qa-missing",
    evidence: { value: 404 },
  }),
  finding("smoke", {
    ruleId: "smoke:page-error",
    severity: "serious",
    title: "Uncaught JavaScript exception",
    description: "The page threw an exception that nothing caught: “Error: uncaught kaboom”. Code after the throw does not run, so parts of the page may not work.",
    recommendation: "Fix the error in the page script (see the stack below) and add error handling around code that can fail.",
    url: SAMPLE_PAGES["qa-console"],
    pageId: "qa-console",
    evidence: { snippet: "Error: uncaught kaboom\n    at http://127.0.0.1:4173/qa/console:3:61", screenshot: "actions/smoke/failures/qa-console.png" },
  }),
  finding("smoke", {
    ruleId: "smoke:console-error",
    severity: "moderate",
    title: "Console errors",
    description: "The browser console logged 3 errors while the page loaded.",
    recommendation: "Open the page with DevTools and fix the logged errors; they often point to broken scripts or missing resources.",
    url: SAMPLE_PAGES["qa-console"],
    pageId: "qa-console",
    occurrences: 3,
    evidence: { snippet: pages[2].consoleErrors.join("\n") },
  }),
  finding("smoke", {
    ruleId: "smoke:failed-request",
    severity: "moderate",
    title: "Sub-resources failed to load",
    description: "2 requests made by the page failed: an image (404) and a fetch call (500).",
    recommendation: "Fix or remove the references to missing files, and make sure the API endpoint /qa/api/fail responds successfully.",
    url: SAMPLE_PAGES["qa-console"],
    pageId: "qa-console",
    occurrences: 2,
    evidence: { snippet: `404 image ${u("/qa/missing.png")}\n500 fetch ${u("/qa/api/fail")}` },
  }),
  finding("smoke", {
    ruleId: "smoke:failed-request",
    severity: "moderate",
    title: "Sub-resources failed to load",
    description: "1 request made by the page failed: a script was blocked (net::ERR_BLOCKED_BY_CLIENT).",
    recommendation: "Serve third-party scripts over HTTPS from a reliable host, or remove them.",
    url: SAMPLE_PAGES["qa-missing"],
    pageId: "qa-missing",
    evidence: { snippet: "blocked script http://insecure-cdn.example.net/track.js (net::ERR_BLOCKED_BY_CLIENT)" },
  }),
];

const counts = testCounts(records);

export const smokeResult: ActionResult<SmokeData> = result(
  "smoke",
  findings,
  { pages, tests, records },
  {
    metrics: [
      { label: "Pages checked", value: pages.length },
      { label: "Pages failing", value: pages.filter((p) => !p.passed).length, tone: "bad" },
      { label: "Console errors", value: pages.reduce((a, p) => a + p.consoleErrors.length, 0), tone: "warn" },
    ],
    tests: counts,
  }
);

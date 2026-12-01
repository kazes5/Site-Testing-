// smoke: a page collector on discover. While the crawl has each page open it tracks the
// main-document status, console errors, uncaught exceptions, failed / >= 400 sub-resources
// and mixed content, using the same StepTracker the exported suite uses. Each page becomes a
// GeneratedTest (goto, expectStatus 399, expectNoConsoleErrors, expectNoFailedRequests) and a
// TestRecord derived from what the crawl observed, so no second page load is needed.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { SmokeData, SmokePage } from "../results";
import type { GeneratedTest, Step, StepResult, TestRecord } from "../../steps/types";
import { countRecords } from "../../steps/interpreter";
import { redactUrl } from "../../safety/redact";
import {
  assertNoConsoleErrors,
  assertNoFailedRequests,
  assertStatus,
  StepTracker,
  stepTitle,
} from "../../suite/runtime/stepRuntime";
import type { ActionDefinition, FindingInput, Severity } from "../types";

export type SmokeOptions = Record<string, never>;

const MAX_MESSAGES = 20;
const STATUS_MAX = 399;

function hash(s: string, n = 10): string {
  return crypto.createHash("sha1").update(s).digest("hex").slice(0, n);
}

function redactText(s: string): string {
  return s.replace(/https?:\/\/[^\s"'<>)]+/g, (u) => redactUrl(u)).slice(0, 500);
}

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  } catch {
    return url;
  }
}

export function smokeTestId(pageUrl: string): string {
  return `smoke-${hash(`smoke|${pageUrl}`)}`;
}

export function smokeSteps(url: string): Step[] {
  return [{ op: "goto", url }, { op: "expectStatus", max: STATUS_MAX }, { op: "expectNoConsoleErrors" }, { op: "expectNoFailedRequests" }];
}

/** http:// sub-resources requested by an https:// page. */
export function mixedContent(pageUrl: string, requests: { url: string }[]): string[] {
  if (!/^https:/i.test(pageUrl)) return [];
  return Array.from(new Set(requests.map((r) => r.url).filter((u) => /^http:/i.test(u)))).map(redactUrl);
}

/**
 * The record the compiled test would produce for what the crawl saw: the same assertions
 * (shared runtime), the first failure fails the test and later steps are skipped.
 */
export function recordFromObservation(test: GeneratedTest, tracker: StepTracker, screenshot?: string): TestRecord {
  const checks: (() => void)[] = [
    () => {
      if (tracker.status === null || tracker.status === 0) throw new Error(`Could not open ${pathOf(test.pageUrl ?? "")}`);
    },
    () => assertStatus(tracker, STATUS_MAX),
    () => assertNoConsoleErrors(tracker),
    () => assertNoFailedRequests(tracker),
  ];
  const steps: StepResult[] = [];
  let error: string | undefined;
  test.steps.forEach((step, index) => {
    const title = stepTitle(step);
    if (error) return steps.push({ index, op: step.op, title, status: "skipped", durationMs: 0 });
    try {
      checks[index]?.();
      steps.push({ index, op: step.op, title, status: "passed", durationMs: 0 });
    } catch (err) {
      error = redactText(err instanceof Error ? err.message : String(err));
      steps.push({ index, op: step.op, title, status: "failed", error, durationMs: 0 });
    }
  });
  return {
    id: test.id,
    actionId: test.actionId,
    title: test.title,
    ...(test.pageId ? { pageId: test.pageId } : {}),
    ...(test.pageUrl ? { pageUrl: test.pageUrl } : {}),
    status: error ? "failed" : "passed",
    durationMs: 0,
    steps,
    ...(error ? { error } : {}),
    ...(error && screenshot ? { screenshot } : {}),
  };
}

interface Group {
  key: string;
  pages: { pageId: string; url: string }[];
  sample: string;
  extra?: Record<string, unknown>;
}

function groupBy<T>(items: { page: SmokePage; value: T }[], keyOf: (v: T) => string, sampleOf: (v: T) => string): Group[] {
  const groups = new Map<string, Group>();
  for (const { page, value } of items) {
    const key = keyOf(value);
    const g = groups.get(key) ?? { key, pages: [], sample: sampleOf(value) };
    if (!g.pages.some((p) => p.pageId === page.pageId)) g.pages.push({ pageId: page.pageId, url: page.url });
    groups.set(key, g);
  }
  return Array.from(groups.values());
}

function foundOn(g: Group): string {
  const shown = g.pages.slice(0, 5).map((p) => pathOf(p.url));
  return `${shown.join(", ")}${g.pages.length > 5 ? ` and ${g.pages.length - 5} more` : ""}`;
}

export const smokeAction: ActionDefinition<SmokeOptions, SmokeData> = {
  id: "smoke",
  label: "Smoke",
  description:
    "Checks that every mapped page loads: no 4xx/5xx main document, no console errors or uncaught exceptions, no failed or 4xx/5xx images, scripts and API calls, and no mixed content. Runs during the crawl and produces one test per page.",
  category: "Functional",
  kind: "page-collector",
  risk: "passive",
  dependsOn: ["discover"],
  defaultOptions: {},

  collector(ctx) {
    const pages: SmokePage[] = [];
    const tests: GeneratedTest[] = [];
    const records: TestRecord[] = [];
    let tracker: StepTracker | null = null;

    return {
      async beforeNavigate(page) {
        tracker?.detach();
        tracker = new StepTracker().attach(page);
      },

      async afterLoad(page, pc) {
        const t = tracker;
        tracker = null;
        if (!t) return;
        t.detach(); // the crawl reuses one page for every URL
        if (t.status === null) t.status = 0;

        const entry: SmokePage = {
          pageId: pc.pageId,
          url: pc.url,
          status: t.status ?? 0,
          consoleErrors: t.consoleErrors.slice(0, MAX_MESSAGES).map(redactText),
          pageErrors: t.pageErrors.slice(0, MAX_MESSAGES).map(redactText),
          failedRequests: t.failedRequests.slice(0, 50).map((f) => ({
            url: redactUrl(f.url),
            status: f.status,
            ...(f.error ? { error: f.error } : {}),
            resourceType: f.resourceType,
          })),
          mixedContent: mixedContent(page.url() || pc.url, t.requests),
          passed: false,
        };

        // The exported suite must not visit sign-out / delete-style URLs, even though the
        // crawl followed the link; the page still appears in the smoke data.
        const verdict = ctx.guard.check({ href: pc.url });
        if (verdict.dangerous) {
          entry.passed = entry.status > 0 && entry.status <= STATUS_MAX && !t.consoleErrors.length && !t.pageErrors.length && !t.failedRequests.length;
          pages.push(entry);
          ctx.log("info", `Smoke: no test generated for ${pathOf(pc.url)} (matches the dangerous-action list: ${verdict.matched})`);
          return;
        }

        const test: GeneratedTest = {
          id: smokeTestId(pc.url),
          actionId: "smoke",
          title: `Page loads cleanly: ${pathOf(pc.url)}`,
          description: "The page responds with a non-error status, logs no console errors or uncaught exceptions, and every sub-resource loads.",
          pageId: pc.pageId,
          pageUrl: pc.url,
          tags: ["smoke"],
          steps: smokeSteps(pc.url),
        };
        const shotRel = `screenshots/${pc.pageId}.png`;
        const screenshot = fs.existsSync(path.join(ctx.runDir, shotRel)) ? shotRel : undefined;
        const record = recordFromObservation(test, t, screenshot);
        entry.passed = record.status === "passed";
        pages.push(entry);
        tests.push(test);
        records.push(record);
        ctx.event("test_result", record);
      },

      finalize() {
        tracker?.detach();
        emitFindings(pages, (f) => ctx.finding(f));
        return { pages, tests, records };
      },
    };
  },

  summarize: (d) => {
    const failing = d.pages.filter((p) => !p.passed).length;
    return {
      score: d.pages.length ? Math.round(((d.pages.length - failing) / d.pages.length) * 100) : undefined,
      metrics: [
        { label: "Pages checked", value: d.pages.length },
        { label: "Pages with problems", value: failing, tone: failing ? "bad" : "good" },
        { label: "HTTP errors", value: d.pages.filter((p) => p.status >= 400).length, tone: d.pages.some((p) => p.status >= 400) ? "bad" : "good" },
        {
          label: "Console errors",
          value: d.pages.reduce((a, p) => a + p.consoleErrors.length + p.pageErrors.length, 0),
          tone: d.pages.some((p) => p.consoleErrors.length || p.pageErrors.length) ? "warn" : "good",
        },
        {
          label: "Failed requests",
          value: d.pages.reduce((a, p) => a + p.failedRequests.length, 0),
          tone: d.pages.some((p) => p.failedRequests.length) ? "warn" : "good",
        },
      ],
      tests: countRecords(d.records),
    };
  },
};

function findingId(rule: string, key: string): string {
  return hash(`smoke|${rule}|${key}`, 16);
}

/** Groups repeated problems into one finding each (with `occurrences`). */
export function emitFindings(pages: SmokePage[], finding: (f: FindingInput) => void): void {
  for (const p of pages) {
    if (p.status < 400) continue;
    const notFound = p.status === 404 || p.status === 410;
    finding({
      id: findingId("http-error", p.url),
      ruleId: "smoke:http-error",
      severity: "serious",
      title: `HTTP ${p.status} on ${pathOf(p.url)}`,
      description: `The page ${redactUrl(p.url)} returned HTTP ${p.status}, so visitors get an error page instead of content.`,
      recommendation: notFound
        ? "Restore the page, redirect it (301) to its replacement, or remove the links that point to it."
        : "Check the server logs for this URL and fix the error; until then, monitor it and avoid linking to it.",
      url: redactUrl(p.url),
      pageId: p.pageId,
      evidence: { value: p.status },
    });
  }

  const emitGroups = (
    groups: Group[],
    rule: string,
    severity: Severity,
    title: (g: Group) => string,
    description: (g: Group) => string,
    recommendation: string
  ) => {
    for (const g of groups) {
      finding({
        id: findingId(rule, g.key),
        ruleId: `smoke:${rule}`,
        severity,
        title: title(g),
        description: description(g),
        recommendation,
        url: redactUrl(g.pages[0].url),
        pageId: g.pages[0].pageId,
        evidence: { snippet: g.sample },
        ...(g.pages.length > 1 ? { occurrences: g.pages.length } : {}),
      });
    }
  };

  // "Failed to load resource" console messages repeat what failed-resource / http-error report.
  const consoleItems = pages.flatMap((page) =>
    page.consoleErrors.filter((m) => !/^Failed to load resource/i.test(m)).map((value) => ({ page, value }))
  );
  emitGroups(
    groupBy(consoleItems, (m) => m, (m) => m),
    "console-error",
    "moderate",
    (g) => `Console error: ${g.sample.slice(0, 80)}`,
    (g) => `The browser console logged an error on ${g.pages.length} page(s): ${foundOn(g)}.`,
    "Open the page with the browser developer tools, find the code that logs this error and fix its cause (or stop logging expected conditions as errors)."
  );

  emitGroups(
    groupBy(pages.flatMap((page) => page.pageErrors.map((value) => ({ page, value }))), (m) => m, (m) => m),
    "page-error",
    "serious",
    (g) => `Uncaught exception: ${g.sample.slice(0, 80)}`,
    (g) => `An uncaught JavaScript exception was thrown on ${g.pages.length} page(s): ${foundOn(g)}. Code after the error does not run, so parts of the page may be broken.`,
    "Fix the script that throws (see the stack trace in the developer tools) and handle the failure case instead of letting the exception escape."
  );

  const failedItems = pages.flatMap((page) => page.failedRequests.map((value) => ({ page, value })));
  emitGroups(
    groupBy(
      failedItems,
      (f) => f.url,
      (f) => `${f.status ?? f.error ?? "failed"} ${f.resourceType} ${f.url}`
    ),
    "failed-resource",
    "moderate",
    (g) => `Failed ${g.sample.split(" ")[1] ?? "request"}: ${pathOf(g.key)}`,
    (g) => `The request ${g.key} failed (${g.sample.split(" ")[0]}) on ${g.pages.length} page(s): ${foundOn(g)}.`,
    "Restore the missing file or endpoint, fix the server error, or remove the reference to it from the page."
  );

  const mixedItems = pages.flatMap((page) => page.mixedContent.map((value) => ({ page, value })));
  emitGroups(
    groupBy(mixedItems, (u) => u, (u) => u),
    "mixed-content",
    "moderate",
    (g) => `Mixed content: ${g.key.slice(0, 80)}`,
    (g) => `An https page loads ${g.key} over plain http on ${g.pages.length} page(s): ${foundOn(g)}. Browsers block or warn about it, and it can be tampered with in transit.`,
    "Load the resource over https (or a protocol-relative/relative URL) and add a Content-Security-Policy upgrade-insecure-requests directive."
  );
}

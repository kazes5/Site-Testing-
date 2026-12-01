// In-app step interpreter (PLAN_V2 §5.3): runs a GeneratedTest live on a Playwright page and
// returns a TestRecord with one human-readable result per step. The op implementations live
// in src/lib/suite/runtime/stepRuntime.ts, which the exported suite runs too.
import fs from "fs";
import path from "path";
import type { Page } from "playwright";
import type { RequestGuard } from "../safety/requestGuard";
import { needsConsentDismissal, RuntimeStep, StepRunner, stepTitle } from "../suite/runtime/stepRuntime";
import type { GeneratedTest, Step, StepResult, TestRecord } from "./types";

// Compile-time proof that the runtime's step shape and the contract stay identical.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _stepShapesMatch: Same<Step, RuntimeStep> = true;
void _stepShapesMatch;

export { stepTitle };

export interface RunTestOptions {
  /** Run folder; failure screenshots are written under it and recorded relative to it. */
  runDir?: string;
  /** Folder for failure screenshots, relative to runDir (default "test-screenshots"). */
  screenshotDir?: string;
  /** Installed on the page's context by the caller; `submit` steps run inside allowSubmissions(). */
  requestGuard?: RequestGuard;
  signal?: AbortSignal;
  /** Dismiss cookie banners after each goto. Default: only for tests that interact with the page. */
  dismissConsentBanners?: boolean;
  onStep?(result: StepResult, test: GeneratedTest): void;
}

class AbortedError extends Error {
  constructor() {
    super("Cancelled");
  }
}

function abortable<T>(start: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return start();
  if (signal.aborted) return Promise.reject(new AbortedError());
  const promise = start();
  promise.catch(() => undefined); // an abandoned step may still fail later; that is expected
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new AbortedError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener("abort", onAbort);
        reject(e);
      }
    );
  });
}

export function safeFileName(id: string): string {
  return id.replace(/[^A-Za-z0-9_.-]+/g, "_").slice(0, 120) || "test";
}

/**
 * Runs every step in order. The first failing step fails the test: a screenshot is taken and
 * the remaining steps are marked skipped. Cancelling via `signal` stops at the current step
 * and returns a record with status "skipped".
 */
export async function runTest(page: Page, test: GeneratedTest, opts: RunTestOptions = {}): Promise<TestRecord> {
  const guard = opts.requestGuard;
  const runner = new StepRunner(page, {
    allowSubmissions: guard ? (fn) => guard.allowSubmissions(fn) : undefined,
    screenshot: opts.runDir
      ? async (p, name) => {
          const rel = path.join(opts.screenshotDir ?? "test-screenshots", `${safeFileName(test.id)}-${safeFileName(name)}.png`);
          fs.mkdirSync(path.dirname(path.join(opts.runDir!, rel)), { recursive: true });
          await p.screenshot({ path: path.join(opts.runDir!, rel), fullPage: true });
        }
      : undefined,
  });
  runner.dismissConsentBanners = opts.dismissConsentBanners ?? needsConsentDismissal(test.steps);

  const started = Date.now();
  const steps: StepResult[] = [];
  let status: TestRecord["status"] = "passed";
  let error: string | undefined;
  let screenshot: string | undefined;

  try {
    for (let i = 0; i < test.steps.length; i++) {
      const step = test.steps[i];
      const title = stepTitle(step);
      if (status !== "passed") {
        steps.push({ index: i, op: step.op, title, status: "skipped", durationMs: 0 });
        continue;
      }
      const t0 = Date.now();
      try {
        await abortable(() => runner.run(step), opts.signal);
        steps.push({ index: i, op: step.op, title, status: "passed", durationMs: Date.now() - t0 });
      } catch (err) {
        if (err instanceof AbortedError) {
          status = "skipped";
          error = "Cancelled";
          steps.push({ index: i, op: step.op, title, status: "skipped", error, durationMs: Date.now() - t0 });
        } else {
          status = "failed";
          error = err instanceof Error ? err.message : String(err);
          steps.push({ index: i, op: step.op, title, status: "failed", error, durationMs: Date.now() - t0 });
          screenshot = await failureScreenshot(page, test, opts);
        }
      }
      opts.onStep?.(steps[steps.length - 1], test);
    }
  } finally {
    runner.dispose();
  }

  return {
    id: test.id,
    actionId: test.actionId,
    title: test.title,
    ...(test.pageId ? { pageId: test.pageId } : {}),
    ...(test.pageUrl ? { pageUrl: test.pageUrl } : {}),
    status,
    durationMs: Date.now() - started,
    steps,
    ...(error ? { error } : {}),
    ...(screenshot ? { screenshot } : {}),
  };
}

async function failureScreenshot(page: Page, test: GeneratedTest, opts: RunTestOptions): Promise<string | undefined> {
  if (!opts.runDir) return undefined;
  const rel = path.posix.join((opts.screenshotDir ?? "test-screenshots").split(path.sep).join("/"), `${safeFileName(test.id)}.png`);
  try {
    fs.mkdirSync(path.dirname(path.join(opts.runDir, rel)), { recursive: true });
    await page.screenshot({ path: path.join(opts.runDir, rel), fullPage: true, timeout: 10_000 });
    return rel;
  } catch {
    return undefined; // the page may be gone (crashed, closed); the record still has the error
  }
}

/** Runs tests one after another on the same page, stopping early when the signal aborts. */
export async function runTests(page: Page, tests: GeneratedTest[], opts: RunTestOptions = {}): Promise<TestRecord[]> {
  const records: TestRecord[] = [];
  for (const test of tests) {
    if (opts.signal?.aborted) break;
    records.push(await runTest(page, test, opts));
  }
  return records;
}

/** Counts for ActionSummary.tests. */
export function countRecords(records: TestRecord[]): { passed: number; failed: number; skipped: number } {
  const out = { passed: 0, failed: 0, skipped: 0 };
  for (const r of records) out[r.status]++;
  return out;
}

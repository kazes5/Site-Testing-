// Shared E2E helpers: a `test` whose page fails on console errors, fixture URL, run API helpers.
import { test as base, expect, APIRequestContext, Page } from "@playwright/test";

export function fixtureUrl(): string {
  const url = process.env.SE_E2E_FIXTURE_URL;
  if (!url) throw new Error("SE_E2E_FIXTURE_URL is not set (globalSetup did not run)");
  return url;
}
export const qaSeed = () => `${fixtureUrl()}qa/`;

export interface ConsoleProblem {
  url: string;
  text: string;
}

/**
 * `page` collects console errors and uncaught page errors; every test fails if any appeared
 * ("no console errors on any page"). Opt out per test with test.use({ allowConsoleErrors: true }).
 */
export const test = base.extend<{ consoleProblems: ConsoleProblem[]; allowConsoleErrors: boolean }>({
  allowConsoleErrors: [false, { option: true }],
  consoleProblems: async ({}, use) => {
    await use([]);
  },
  page: async ({ page, consoleProblems, allowConsoleErrors }, use) => {
    page.on("console", (m) => {
      if (m.type() === "error") consoleProblems.push({ url: page.url(), text: m.text() });
    });
    page.on("pageerror", (e) => consoleProblems.push({ url: page.url(), text: `uncaught: ${e.message}` }));
    await use(page);
    if (!allowConsoleErrors) expect(consoleProblems, "browser console errors").toEqual([]);
  },
});
export { expect };

export interface RunBody {
  url?: string;
  actions: { id: string; options?: unknown }[];
  settings?: Record<string, unknown>;
  optIns?: { formSubmissions?: boolean; intrusive?: boolean };
  confirmHost?: string;
}

/** Starts a run through the API (attested, on the QA section unless url is given). */
export async function createRun(request: APIRequestContext, body: RunBody): Promise<string> {
  const res = await request.post("/api/runs", {
    data: { url: qaSeed(), attestation: true, settings: { maxPages: 30, maxDepth: 2, includePatterns: ["/qa"] }, ...body },
  });
  const json = await res.json();
  expect(res.status(), JSON.stringify(json)).toBe(201);
  return json.runId as string;
}

export async function runState(request: APIRequestContext, runId: string): Promise<any> {
  const res = await request.get(`/api/runs/${runId}`);
  expect(res.ok()).toBe(true);
  return (await res.json()).run;
}

const TERMINAL = ["completed", "completed_with_errors", "failed", "cancelled", "interrupted"];

export async function waitForRun(request: APIRequestContext, runId: string, timeoutMs = 300_000): Promise<any> {
  const start = Date.now();
  for (;;) {
    const run = await runState(request, runId);
    if (TERMINAL.includes(run.status)) return run;
    if (Date.now() - start > timeoutMs) throw new Error(`run ${runId} still ${run.status} after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** Waits until no run is queued or running (the app runs one at a time). */
export async function waitForIdle(request: APIRequestContext, timeoutMs = 300_000): Promise<void> {
  const start = Date.now();
  for (;;) {
    const res = await request.get("/api/runs");
    const runs: { status: string }[] = (await res.json()).runs;
    if (!runs.some((r) => ["queued", "running"].includes(r.status))) return;
    if (Date.now() - start > timeoutMs) throw new Error("runs still active");
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** Opens a dashboard tab by the start of its accessible name ("Findings", "Tests (12)" …). */
export async function openTab(page: Page, name: string) {
  const tab = page.getByRole("tab", { name: new RegExp(`^${name}\\b`, "i") });
  await expect(tab).toBeVisible();
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

export const SEVERITY_ORDER = ["critical", "serious", "moderate", "minor", "info"];

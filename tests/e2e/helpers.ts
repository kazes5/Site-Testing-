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

export interface FixtureCounters {
  mutations: string[];
  dangerousHits: string[];
}

function controlUrl(): string {
  const url = process.env.SE_E2E_CONTROL_URL;
  if (!url) throw new Error("SE_E2E_CONTROL_URL is not set (globalSetup did not run)");
  return url;
}

/** The fixture site's safety counters (every non-GET request; every dangerous URL hit). */
export async function fixtureCounters(): Promise<FixtureCounters> {
  return (await fetch(`${controlUrl()}/counters`)).json();
}

async function truncateCounters(to: { m: number; d: number }): Promise<FixtureCounters> {
  return (await fetch(`${controlUrl()}/truncate?m=${to.m}&d=${to.d}`, { method: "POST" })).json();
}

export const DEFAULT_SETTINGS = { hostLabels: {}, denylistExtra: [], allowlistExtra: [] };

/**
 * - `page` collects console errors and uncaught page errors; every test fails if any appeared
 *   ("no console errors on any page"). Opt out per test with test.use({ allowConsoleErrors: true }).
 * - `fixtureSafety` (automatic): every test starts with default settings (the fixture host is
 *   production, so a demo label saved by an earlier test can never leak into a later run) and
 *   fails if the fixture received a mutating request or a dangerous hit during the test.
 *   A test that deliberately runs in full mode sets test.use({ fullModeOnFixture: true }): its
 *   mutations are allowed and removed afterwards; dangerous hits still fail it.
 */
export const test = base.extend<{
  consoleProblems: ConsoleProblem[];
  allowConsoleErrors: boolean;
  fullModeOnFixture: boolean;
  fixtureSafety: void;
}>({
  fullModeOnFixture: [false, { option: true }],
  fixtureSafety: [
    async ({ request, fullModeOnFixture }, use) => {
      const reset = await request.put("/api/settings", { data: DEFAULT_SETTINGS });
      expect(reset.ok(), "reset settings to defaults").toBe(true);
      const before = await fixtureCounters();
      await use();
      const after = await fixtureCounters();
      const newMutations = after.mutations.slice(before.mutations.length);
      const newDangerous = after.dangerousHits.slice(before.dangerousHits.length);
      if (fullModeOnFixture) await truncateCounters({ m: before.mutations.length, d: before.dangerousHits.length });
      expect(newDangerous, "dangerous URLs requested on the fixture during this test").toEqual([]);
      if (!fullModeOnFixture) expect(newMutations, "mutating requests sent to the fixture during this test").toEqual([]);
    },
    { auto: true },
  ],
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

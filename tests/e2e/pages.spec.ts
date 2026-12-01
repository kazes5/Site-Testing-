// E2E: Runs page, cancelling a run, and no console errors on any page. Uses Phase 1 actions only
// (discover, extract), so it is independent of the Phase 2 actions; the starter spec covers the
// Phase 2 tabs (with the same console-error guard on its page).
import type { APIRequestContext } from "@playwright/test";
import { createRun, expect, test, waitForIdle, waitForRun } from "./helpers";

let finishedRunId = "";
async function finishedRun(request: APIRequestContext): Promise<string> {
  if (finishedRunId) return finishedRunId;
  await waitForIdle(request);
  const id = await createRun(request, { actions: [{ id: "discover", options: { useSitemap: false } }, { id: "extract" }], settings: { maxPages: 4, maxDepth: 1, includePatterns: ["/qa"] } });
  const run = await waitForRun(request, id);
  expect(run.status).toBe("completed");
  finishedRunId = id;
  return id;
}

test("runs page lists the run", async ({ page, request }) => {
  const runId = await finishedRun(request);
  await page.goto("/runs");
  await expect(page.getByRole("heading", { name: "Runs" })).toBeVisible();
  const link = page.locator(`a[href="/runs/${runId}"]`);
  await expect(link).toBeVisible();
  await expect(link).toHaveText("127.0.0.1");
  await expect(page.locator("tr", { has: link })).toContainText(/completed/);
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/runs/${runId}$`));
  await expect(page.locator(".pill.pill-completed")).toBeVisible();
});

test("cancel a run from the dashboard", async ({ page, request }) => {
  await waitForIdle(request);
  // slow crawl (delay between pages) so there is time to cancel it
  const runId = await createRun(request, {
    actions: [{ id: "discover", options: { useSitemap: false } }, { id: "extract" }],
    settings: { maxPages: 30, maxDepth: 2, delayMs: 3000, includePatterns: ["/qa"] },
  });
  await page.goto(`/runs/${runId}`);
  await expect(page.locator(".pill.pill-running")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".pill.pill-cancelled")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Resume" })).toBeVisible();
  const run = await waitForRun(request, runId, 60_000);
  expect(run.status).toBe("cancelled");
  expect(run.actions.find((a: { id: string }) => a.id === "discover").status).toBe("cancelled");
});

for (const path of ["/", "/runs", "/settings"]) {
  test(`no console errors on ${path}`, async ({ page, consoleProblems }) => {
    const res = await page.goto(path);
    expect(res?.status(), `${path} exists`).toBeLessThan(400);
    await page.waitForLoadState("networkidle");
    await expect(page.locator(".app-shell").first()).toBeVisible();
    expect(consoleProblems).toEqual([]);
  });
}

test("no console errors on the dashboard (every tab)", async ({ page, request, consoleProblems }) => {
  const runId = await finishedRun(request);
  await page.goto(`/runs/${runId}`);
  await expect(page.locator(".pill.pill-completed")).toBeVisible();
  const tabs = page.getByRole("tab");
  const n = await tabs.count();
  expect(n).toBeGreaterThan(3);
  for (let i = 0; i < n; i++) {
    await tabs.nth(i).click();
    await page.waitForLoadState("networkidle");
  }
  expect(consoleProblems).toEqual([]);
});

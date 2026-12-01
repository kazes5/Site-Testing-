// E2E: Runs page, cancelling a run, and no console errors on any page.
import { createRun, expect, test, waitForIdle, waitForRun } from "./helpers";

test.describe.configure({ mode: "serial" });

let finishedRunId = "";

test.beforeAll(async ({ request }) => {
  await waitForIdle(request);
  finishedRunId = await createRun(request, { actions: [{ id: "discover", options: { useSitemap: false } }, { id: "smoke" }], settings: { maxPages: 4, maxDepth: 1, includePatterns: ["/qa"] } });
  const run = await waitForRun(request, finishedRunId);
  expect(run.status).toBe("completed");
});

test("runs page lists the run", async ({ page }) => {
  await page.goto("/runs");
  await expect(page.getByRole("heading", { name: "Runs" })).toBeVisible();
  const link = page.locator(`a[href="/runs/${finishedRunId}"]`);
  await expect(link).toBeVisible();
  await expect(link).toHaveText("127.0.0.1");
  const row = page.locator("tr", { has: link });
  await expect(row).toContainText(/completed/);
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/runs/${finishedRunId}$`));
  await expect(page.locator(".pill.pill-completed")).toBeVisible();
});

test("cancel a run from the dashboard", async ({ page, request }) => {
  await waitForIdle(request);
  // slow crawl (delay between pages) so there is time to cancel it
  const runId = await createRun(request, { actions: [{ id: "discover", options: { useSitemap: false } }, { id: "smoke" }, { id: "headers" }], settings: { maxPages: 30, maxDepth: 2, delayMs: 3000, includePatterns: ["/qa"] } });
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

for (const path of ["/", "/runs", "/settings", "DASHBOARD"]) {
  test(`no console errors on ${path === "DASHBOARD" ? "the dashboard (every tab)" : path}`, async ({ page, consoleProblems }) => {
    if (path === "DASHBOARD") {
      await page.goto(`/runs/${finishedRunId}`);
      await expect(page.locator(".pill.pill-completed")).toBeVisible();
      const tabs = page.getByRole("tab");
      const n = await tabs.count();
      expect(n).toBeGreaterThan(3);
      for (let i = 0; i < n; i++) {
        await tabs.nth(i).click();
        await page.waitForLoadState("networkidle");
      }
    } else {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await expect(page.locator("main, .app-shell").first()).toBeVisible();
    }
    expect(consoleProblems).toEqual([]);
  });
}

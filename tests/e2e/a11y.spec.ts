// E2E: axe (WCAG 2 A/AA) has no serious or critical violations on the main pages and the dashboard.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { createRun, expect, openTab, test, waitForIdle, waitForRun } from "./helpers";

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.impact} ${v.id}: ${v.help} — ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
}

for (const path of ["/", "/runs", "/settings"]) {
  test(`axe: no serious/critical violations on ${path}`, async ({ page }) => {
    const res = await page.goto(path);
    expect(res?.status(), `${path} exists`).toBeLessThan(400);
    await page.waitForLoadState("networkidle");
    expect(await seriousViolations(page)).toEqual([]);
  });
}

test("axe: no serious/critical violations on the dashboard (overview and result tabs)", async ({ page, request }) => {
  await waitForIdle(request);
  const runId = await createRun(request, {
    actions: [{ id: "discover", options: { useSitemap: false } }, { id: "extract" }, { id: "smoke" }, { id: "links" }, { id: "form-validation" }, { id: "headers" }],
  });
  await waitForRun(request, runId);
  await page.goto(`/runs/${runId}`);
  await expect(page.locator(".pill").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  const problems: string[] = (await seriousViolations(page)).map((v) => `[overview] ${v}`);
  for (const tab of ["Findings", "Tests", "Form validation", "Link checks", "Headers", "Smoke"]) {
    await openTab(page, tab);
    await page.waitForLoadState("networkidle");
    problems.push(...(await seriousViolations(page)).map((v) => `[${tab}] ${v}`));
  }
  expect(problems).toEqual([]);
});

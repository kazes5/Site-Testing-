// E2E: axe (WCAG 2 A/AA) has no serious or critical violations on the main pages and the dashboard.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { createRun, expect, openTab, test, waitForIdle, waitForRun } from "./helpers";

test.describe.configure({ mode: "serial" });

let runId = "";

test.beforeAll(async ({ request }) => {
  await waitForIdle(request);
  runId = await createRun(request, {
    actions: [{ id: "discover", options: { useSitemap: false } }, { id: "extract" }, { id: "smoke" }, { id: "links" }, { id: "form-validation" }, { id: "headers" }],
    settings: { maxPages: 30, maxDepth: 2, includePatterns: ["/qa"] },
  });
  await waitForRun(request, runId);
});

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.impact} ${v.id}: ${v.help} — ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
}

for (const path of ["/", "/runs", "/settings"]) {
  test(`axe: no serious/critical violations on ${path}`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    expect(await seriousViolations(page)).toEqual([]);
  });
}

test("axe: no serious/critical violations on the dashboard (overview and result tabs)", async ({ page }) => {
  await page.goto(`/runs/${runId}`);
  await expect(page.locator(".pill").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  const problems: string[] = (await seriousViolations(page)).map((v) => `[overview] ${v}`);
  for (const tab of ["Findings", "Tests", "Form validation", "Links", "Headers", "Smoke"]) {
    await openTab(page, tab);
    await page.waitForLoadState("networkidle");
    problems.push(...(await seriousViolations(page)).map((v) => `[${tab}] ${v}`));
  }
  expect(problems).toEqual([]);
});

// E2E: New run → "Starter tests" preset on the fixture /qa/ section → live dashboard → results tabs.
import { expect, openTab, qaSeed, SEVERITY_ORDER, test, waitForIdle } from "./helpers";

test.describe.configure({ mode: "serial" });

test("starter tests preset end to end: start, live progress, reload mid-run, results tabs", async ({ page, request }) => {
  await waitForIdle(request);

  await test.step("New run: URL, Starter tests preset, attestation, start", async () => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "New run" })).toBeVisible();
    await page.getByLabel("URL", { exact: true }).fill(qaSeed());
    // the catalog has loaded once the preset can select real actions
    await page.getByRole("button", { name: /^Starter tests/ }).click();
    for (const name of [/^Smoke\b/i, /^Link checks?\b/i, /^Form validation\b/i, /^Headers\b/i, /^Discover\b/i, /^Extract\b/i]) {
      await expect(page.getByRole("checkbox", { name }).first(), String(name)).toBeChecked();
    }
    // keep the crawl on the QA section (the main site's sitemap lists other pages)
    await page.getByPlaceholder("/docs, /blog").fill("/qa");
    await page.getByRole("checkbox", { name: /I own this site or have permission/ }).check();
    // form-validation is interactive: the production read-only choice is offered but left off
    await expect(page.getByRole("checkbox", { name: /Allow form submissions/ })).not.toBeChecked();
    await page.getByRole("button", { name: "Start run" }).click();
    await page.waitForURL(/\/runs\/run-[A-Za-z0-9-]+$/);
  });

  const progress = page.getByRole("progressbar", { name: "Overall progress" });

  await test.step("dashboard shows live progress", async () => {
    await expect(page.getByRole("heading", { level: 1, name: "127.0.0.1" })).toBeVisible();
    await expect(progress).toBeVisible();
    await expect(page.locator(".pill.pill-running, .pill.pill-queued")).toBeVisible();
    // progress moves while the crawl runs
    await expect.poll(async () => Number(await progress.getAttribute("aria-valuenow")), { timeout: 120_000 }).toBeGreaterThan(0);
    await expect(page.locator(".timeline-item.st-running").first()).toBeVisible();
  });

  await test.step("reload mid-run keeps state", async () => {
    const before = Number(await progress.getAttribute("aria-valuenow"));
    const doneBefore = await page.locator(".timeline-item.st-succeeded").count();
    await page.reload();
    await expect(progress).toBeVisible();
    await expect(page.locator(".timeline-item")).toHaveCount(6);
    // replayed state is never behind what was shown before the reload
    await expect.poll(async () => Number(await progress.getAttribute("aria-valuenow"))).toBeGreaterThanOrEqual(before);
    expect(await page.locator(".timeline-item.st-succeeded").count()).toBeGreaterThanOrEqual(doneBefore);
  });

  await test.step("run completes", async () => {
    await expect(page.locator(".pill.pill-completed")).toBeVisible({ timeout: 300_000 });
    await expect(page.locator(".timeline-item.st-succeeded")).toHaveCount(6);
    await expect(progress).toHaveAttribute("aria-valuenow", "100");
    // production host: interactive actions ran read-only
    await expect(page.getByText(/read-only/).first()).toBeVisible();
  });

  await test.step("Findings tab lists findings by severity", async () => {
    await openTab(page, "Findings");
    const table = page.locator(".findings .findings-table");
    await expect(table).toBeVisible();
    const rows = table.locator("tr.finding-row");
    await expect.poll(() => rows.count()).toBeGreaterThan(5);
    const levels = await rows.evaluateAll((trs) =>
      trs.map((tr) => {
        const badge = tr.querySelector(".sev");
        const cls = Array.from(badge?.classList ?? []).find((c) => c.startsWith("sev-"));
        return cls ? cls.slice(4) : "none";
      })
    );
    expect(levels).not.toContain("none");
    const ranks = levels.map((l) => SEVERITY_ORDER.indexOf(l));
    expect(ranks, `severity order: ${levels.join(", ")}`).toEqual([...ranks].sort((a, b) => a - b));
    await expect(page.locator(".findings-toolbar")).toBeVisible();
    await expect(page.locator(".sev-bar")).toBeVisible();
    await expect(table).toContainText(/server-error|http-error|500/);
    await rows.first().click();
    await expect(page.locator(".finding-detail").first()).toBeVisible();
  });

  await test.step("Tests tab shows records", async () => {
    await openTab(page, "Tests");
    await expect.poll(() => page.locator(".test-status.passed").count()).toBeGreaterThan(0);
    await expect.poll(() => page.locator(".test-status.failed").count()).toBeGreaterThan(0);
  });

  await test.step("Form validation tab shows the case matrix with the read-only banner", async () => {
    await openTab(page, "Form validation");
    const matrix = page.locator("table.case-matrix");
    await expect(matrix.first()).toBeVisible();
    await expect.poll(() => page.locator(".case.pass").count()).toBeGreaterThan(0);
    await expect.poll(() => page.locator(".case.fail").count()).toBeGreaterThan(0);
    await expect(page.getByText(/read-only/i).first()).toBeVisible();
    await expect(page.locator(".run-main")).toContainText(/Delete account|dangerous/i);
  });

  await test.step("Links, Headers and Smoke tabs render", async () => {
    await openTab(page, "Link checks");
    await expect(page.locator(".run-main")).toContainText("/qa/missing");
    await expect(page.locator(".run-main .state-error")).toHaveCount(0);

    await openTab(page, "Headers");
    await expect(page.locator("table.header-matrix").first()).toBeVisible();
    await expect.poll(() => page.locator(".hdr.missing").count()).toBeGreaterThan(0);
    await expect.poll(() => page.locator(".hdr.ok").count()).toBeGreaterThan(0);
    await expect(page.locator(".run-main .state-error")).toHaveCount(0);

    await openTab(page, "Smoke");
    await expect(page.locator(".run-main")).toContainText("/qa/console");
    await expect(page.locator(".run-main .state-error")).toHaveCount(0);
  });
});

// Frontend verification: screenshots of the dev preview, New run, Settings and a mocked run
// dashboard, plus console-error and 390px horizontal-scroll checks.
//
//   SE_DATA_DIR=$(mktemp -d) npx next dev -p 3202     # the dev preview 404s in production builds
//   npx tsx docs/frontend/screenshots.ts [baseUrl]
//
// API responses the backend doesn't serve in this worktree yet (the Phase 2 catalog, settings,
// a finished run) are mocked with the sample data in tests/fixtures/results.
import fs from "fs";
import path from "path";
import { chromium, type Page, type BrowserContext } from "playwright";
import { buildSiteGraph } from "../../src/lib/map/graph";
import {
  SAMPLE_PAGES,
  SAMPLE_RUN_ID,
  sampleCatalog,
  sampleResults,
  sampleRun,
  sampleRunAwaitingReview,
  sampleSettings,
} from "../../tests/fixtures/results";

const BASE = process.argv[2] ?? "http://localhost:3202";
const OUT = path.join(__dirname, "screenshots");
fs.mkdirSync(OUT, { recursive: true });

const problems: string[] = [];
const report: string[] = [];

function watch(page: Page, label: string) {
  page.on("console", (m) => {
    // The 400 scenario is deliberate; the browser logs every failed response.
    if (m.type() === "error" && !(label === "settings" && m.text().includes("status of 400"))) problems.push(`[${label}] console error: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`[${label}] page error: ${e.message}`));
}

async function noHorizontalScroll(page: Page, label: string) {
  const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  const ok = sw <= iw;
  report.push(`${ok ? "OK  " : "FAIL"} ${label}: scrollWidth ${sw} vs innerWidth ${iw}`);
  if (!ok) problems.push(`[${label}] horizontal scroll at 390px (scrollWidth ${sw})`);
}

const graph = buildSiteGraph({
  runId: SAMPLE_RUN_ID,
  seedUrl: SAMPLE_PAGES.qa,
  pages: Object.entries(SAMPLE_PAGES).map(([id, url], i) => ({
    id,
    url,
    title: id.replace(/^qa-?/, "") || "QA home",
    status: id === "qa-missing" ? 404 : id === "qa-server-error" ? 500 : 200,
    depth: i === 0 ? 0 : 1,
    discoveredFrom: i === 0 ? null : "qa",
    links: Object.values(SAMPLE_PAGES).slice(0, 8),
  })),
});

async function mockApi(ctx: BrowserContext, run: typeof sampleRun, opts: { settings400?: boolean } = {}) {
  await ctx.route("**/api/actions", (r) => r.fulfill({ json: sampleCatalog }));
  await ctx.route("**/api/settings", (r) => {
    if (r.request().method() === "PUT") {
      return opts.settings400
        ? r.fulfill({ status: 400, json: { error: "hostLabels.staging..example.com: invalid host", errors: ["hostLabels.staging..example.com: invalid host", "denylistExtra.0: String must contain at least 1 character(s)"] } })
        : r.fulfill({ json: JSON.parse(r.request().postData() ?? "{}") });
    }
    return r.fulfill({ json: sampleSettings });
  });
  const base = `**/api/runs/${SAMPLE_RUN_ID}`;
  await ctx.route(base, (r) => r.fulfill({ json: { run } }));
  await ctx.route(`${base}/events*`, (r) => r.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: "event: end\ndata: {}\n\n" }));
  await ctx.route(`${base}/graph*`, (r) => r.fulfill({ json: graph }));
  await ctx.route(`${base}/files/**`, (r) =>
    r.request().url().endsWith(".json") ? r.fulfill({ json: { runId: SAMPLE_RUN_ID, seedUrl: SAMPLE_PAGES.qa, crawledAt: run.createdAt, pages: [] } }) : r.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>' })
  );
  await ctx.route(`${base}/actions/*`, (r) => {
    const id = r.request().url().split("/").pop()!;
    const state = run.actions.find((a) => a.id === id);
    if (id === "discover") return r.fulfill({ json: { actionId: id, summary: state?.summary, findings: [], data: { discovery: { robots: null, sitemaps: [], sitemapUrls: 0, sitemapTruncated: false }, pagesFromSitemap: 0, skippedCount: 0 } } });
    if (id === "extract") return r.fulfill({ json: { actionId: id, summary: state?.summary, findings: [], data: { pages: {}, totals: { pages: 0, forms: 0, fields: 0, buttons: 0, links: 0, globalElements: 0 } } } });
    if (state?.status !== "succeeded" || !sampleResults[id]) return r.fulfill({ status: 404, json: { error: "No result yet" } });
    return r.fulfill({ json: sampleResults[id] });
  });
  await ctx.route(`${base}/actions/review/input`, (r) => r.fulfill({ json: { accepted: true } }));
}

async function main() {
  const browser = await chromium.launch();
  const desktop = { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 };
  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 };
  try {
    // ---- dev preview ----
    {
      const ctx = await browser.newContext(desktop);
      const page = await ctx.newPage();
      watch(page, "dev/results");
      await page.goto(`${BASE}/dev/results`, { waitUntil: "networkidle" });
      await page.screenshot({ path: path.join(OUT, "dev-results.png"), fullPage: true });
      // Keyboard: expand the first finding group and the first failed test with Enter/Space.
      const firstGroup = page.locator("#findings .rx-row-toggle").first();
      await firstGroup.focus();
      await page.keyboard.press("Enter");
      const expanded = await firstGroup.getAttribute("aria-expanded");
      report.push(`${expanded === "true" ? "OK  " : "FAIL"} finding group expands with Enter (aria-expanded=${expanded})`);
      await page.locator("#findings .finding-detail").first().screenshot({ path: path.join(OUT, "findings-detail.png") });
      await page.locator("#findings").screenshot({ path: path.join(OUT, "findings-table.png") });
      const failedTest = page.locator("#tests details.rx-test:has(.test-status.failed) summary").first();
      await failedTest.focus();
      await page.keyboard.press("Enter");
      await page.locator("#tests").screenshot({ path: path.join(OUT, "tests-view.png") });
      await page.locator("#smoke .rx-row-toggle").first().click();
      await page.locator("#smoke").screenshot({ path: path.join(OUT, "smoke-view.png") });
      await page.locator("#links").screenshot({ path: path.join(OUT, "links-view.png") });
      await page.locator("#headers").screenshot({ path: path.join(OUT, "headers-view.png") });
      await page.locator("#form-validation").screenshot({ path: path.join(OUT, "form-validation-view.png") });
      await page.locator("#suite").screenshot({ path: path.join(OUT, "suite-view.png") });
      // Review gate: untick one case, approve (simulated), see the "continuing" state.
      await page.locator("#review").scrollIntoViewIfNeeded();
      await page.locator("#review").screenshot({ path: path.join(OUT, "review-gate.png") });
      await page.locator('#review input[type=checkbox][aria-label^="Include:"]').first().uncheck();
      const count = await page.locator("#review .rx-review-count").textContent();
      report.push(`OK   review count after unticking one case: "${count}"`);
      await page.locator("#review .review-bar button.primary").click();
      await page.locator("#review .state-loading").waitFor();
      report.push("OK   Approve & continue → 'Approved — the run is continuing…'");
      await page.locator("#review-approved").screenshot({ path: path.join(OUT, "review-approved.png") });
      await ctx.close();

      const m = await browser.newContext(phone);
      const mp = await m.newPage();
      watch(mp, "dev/results@390");
      await mp.goto(`${BASE}/dev/results`, { waitUntil: "networkidle" });
      await mp.locator("#findings .rx-row-toggle").first().click();
      await mp.locator("#tests details.rx-test:has(.test-status.failed) summary").first().click();
      await noHorizontalScroll(mp, "dev/results @390");
      await mp.screenshot({ path: path.join(OUT, "dev-results-390.png"), fullPage: true });
      await m.close();
    }

    // ---- New run (real server catalog, then the mocked full Phase 2 catalog) ----
    {
      const real = await browser.newContext(desktop);
      const rp = await real.newPage();
      watch(rp, "new-run (this worktree's catalog)");
      await rp.goto(`${BASE}/`, { waitUntil: "networkidle" });
      await rp.screenshot({ path: path.join(OUT, "new-run-worktree-catalog.png"), fullPage: true });
      await real.close();

      const ctx = await browser.newContext(desktop);
      await mockApi(ctx, sampleRun);
      const page = await ctx.newPage();
      watch(page, "new-run");
      await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
      await page.getByLabel("URL").fill("https://www.example.com/");
      await page.getByRole("button", { name: "Starter tests" }).click();
      const pressed = await page.getByRole("button", { name: "Starter tests" }).getAttribute("aria-pressed");
      report.push(`${pressed === "true" ? "OK  " : "FAIL"} Starter tests preset is pressed after click`);
      const opt = page.locator(".action-card", { hasText: "Link checks" }).getByRole("button", { name: "Options" });
      await opt.click();
      const safety = await page.getByText("Allow form submissions on this site").isVisible();
      report.push(`${safety ? "OK  " : "FAIL"} interactive action (form validation) shows the form-submissions opt-in`);
      await page.getByText("Allow form submissions on this site").click();
      const confirm = await page.getByText("Type the hostname to confirm").isVisible();
      report.push(`${confirm ? "OK  " : "FAIL"} opting in asks for the hostname`);
      await page.screenshot({ path: path.join(OUT, "new-run-starter.png"), fullPage: true });
      await page.getByRole("button", { name: "Test generation" }).click();
      const note = await page.locator(".panel-head + p").textContent();
      report.push(`OK   Test generation note: "${note}"`);
      await page.locator(".action-group", { hasText: "Suite" }).screenshot({ path: path.join(OUT, "new-run-suite-unavailable.png") });
      await ctx.close();

      const m = await browser.newContext(phone);
      await mockApi(m, sampleRun);
      const mp = await m.newPage();
      watch(mp, "new-run@390");
      await mp.goto(`${BASE}/`, { waitUntil: "networkidle" });
      await mp.getByRole("button", { name: "Starter tests" }).click();
      await noHorizontalScroll(mp, "new run @390");
      await mp.screenshot({ path: path.join(OUT, "new-run-390.png"), fullPage: true });
      await m.close();
    }

    // ---- Settings ----
    {
      const ctx = await browser.newContext(desktop);
      await mockApi(ctx, sampleRun, { settings400: true });
      const page = await ctx.newPage();
      watch(page, "settings");
      await page.goto(`${BASE}/settings`, { waitUntil: "networkidle" });
      await page.screenshot({ path: path.join(OUT, "settings.png"), fullPage: true });
      await page.getByRole("button", { name: "Add host" }).click();
      await page.getByLabel("Host, row 4").fill("staging..example.com");
      await page.getByRole("button", { name: "Save settings" }).click();
      await page.locator(".error-box").waitFor();
      report.push(`OK   settings 400 shown: "${(await page.locator(".error-box").textContent())?.slice(0, 80)}…"`);
      await page.screenshot({ path: path.join(OUT, "settings-400.png"), fullPage: true });
      await ctx.close();

      const ok = await browser.newContext(desktop);
      await mockApi(ok, sampleRun);
      const op = await ok.newPage();
      watch(op, "settings-save");
      await op.goto(`${BASE}/settings`, { waitUntil: "networkidle" });
      await op.getByRole("button", { name: "Remove www.example.com" }).click();
      await op.getByRole("button", { name: "Save settings" }).click();
      await op.getByText(/Saved at/).waitFor();
      report.push("OK   settings save (PUT) → 'Saved at …'");
      await ok.close();

      const m = await browser.newContext(phone);
      await mockApi(m, sampleRun);
      const mp = await m.newPage();
      watch(mp, "settings@390");
      await mp.goto(`${BASE}/settings`, { waitUntil: "networkidle" });
      await noHorizontalScroll(mp, "settings @390");
      await mp.screenshot({ path: path.join(OUT, "settings-390.png"), fullPage: true });
      await m.close();
    }

    // ---- Run dashboard (mocked finished run, then the same run paused at review) ----
    {
      const ctx = await browser.newContext(desktop);
      await mockApi(ctx, sampleRun);
      const page = await ctx.newPage();
      watch(page, "dashboard");
      await page.goto(`${BASE}/runs/${SAMPLE_RUN_ID}`, { waitUntil: "networkidle" });
      await page.getByRole("tab", { name: /Findings/ }).waitFor();
      const tabs = await page.getByRole("tab").allTextContents();
      report.push(`OK   dashboard tabs: ${tabs.join(" | ")}`);
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(OUT, "dashboard-overview.png"), fullPage: true });
      await page.getByRole("tab", { name: /Findings/ }).click();
      await page.screenshot({ path: path.join(OUT, "dashboard-findings.png"), fullPage: true });
      await page.getByRole("tab", { name: "Form validation" }).click();
      await page.screenshot({ path: path.join(OUT, "dashboard-form-validation.png"), fullPage: true });
      await ctx.close();

      const rv = await browser.newContext(desktop);
      await mockApi(rv, sampleRunAwaitingReview);
      const rp = await rv.newPage();
      watch(rp, "dashboard-review");
      let posted: unknown = null;
      rp.on("request", (req) => {
        if (req.url().endsWith("/actions/review/input")) posted = req.postDataJSON();
      });
      await rp.goto(`${BASE}/runs/${SAMPLE_RUN_ID}`, { waitUntil: "networkidle" });
      await rp.getByRole("button", { name: "Review test cases" }).click();
      await rp.locator(".review-bar").waitFor();
      await rp.screenshot({ path: path.join(OUT, "dashboard-review.png"), fullPage: false });
      await rp.getByRole("button", { name: "Approve & continue" }).click();
      await rp.getByText("Approved — the run is continuing").waitFor();
      const body = posted as { input?: { plan?: { pages?: unknown[] } } } | null;
      const okPost = !!body?.input?.plan?.pages;
      report.push(`${okPost ? "OK  " : "FAIL"} review POST body is { input: { plan } } (${body?.input?.plan?.pages?.length ?? 0} pages)`);
      await rv.close();

      const m = await browser.newContext(phone);
      await mockApi(m, sampleRun);
      const mp = await m.newPage();
      watch(mp, "dashboard@390");
      await mp.goto(`${BASE}/runs/${SAMPLE_RUN_ID}`, { waitUntil: "networkidle" });
      await mp.getByRole("tab", { name: /Findings/ }).click();
      await noHorizontalScroll(mp, "dashboard findings @390");
      await m.close();
    }
  } finally {
    await browser.close();
  }
  console.log(report.join("\n"));
  if (problems.length) {
    console.log(`\n${problems.length} problem(s):\n${problems.join("\n")}`);
    process.exit(1);
  }
  console.log("\nNo console errors, no page errors, no horizontal scroll at 390px.");
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});

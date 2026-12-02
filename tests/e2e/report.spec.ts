// E2E (Phase 3): the in-app report at /runs/<id>/report after a Starter-tests run on the fixture
// /qa/ section: open it from the dashboard, switch editions (kept in the URL), download every
// format, regenerate, the branding form (reflected on the client cover), and axe with 0
// violations of any level in both editions × light/dark × 1400px/390px.
import fs from "fs";
import path from "path";
import AxeBuilder from "@axe-core/playwright";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { createRun, expect, test, waitForIdle, waitForRun } from "./helpers";

// Not serial: every test reports on its own (they share one run through ensureRun).

const STARTER = [{ id: "discover", options: { useSitemap: false } }, { id: "extract" }, { id: "smoke" }, { id: "links" }, { id: "form-validation" }, { id: "headers" }];
const TINY_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

// One Starter run shared by every test. Playwright restarts the worker after a failed test (module
// state is lost), so the run id is also kept in a file and reused while that run still exists.
const RUN_FILE = path.join(__dirname, "..", "..", "test-results", "e2e-report-run.json");
let runId = "";

async function reportReady(request: APIRequestContext, id: string): Promise<boolean> {
  return (await request.get(`/api/runs/${id}/report?format=json`)).status() === 200;
}

async function ensureRun(request: APIRequestContext): Promise<string> {
  if (runId) return runId;
  try {
    const saved = JSON.parse(fs.readFileSync(RUN_FILE, "utf-8"));
    const res = await request.get(`/api/runs/${saved.runId}`);
    if (saved.dataDir === process.env.SE_E2E_DATA_DIR && res.ok() && (await res.json()).run.status === "completed") runId = saved.runId;
  } catch {
    /* no saved run */
  }
  if (!runId) {
    await waitForIdle(request);
    const id = await createRun(request, { actions: STARTER });
    const run = await waitForRun(request, id);
    expect(run.status).toBe("completed");
    runId = id;
    fs.mkdirSync(path.dirname(RUN_FILE), { recursive: true });
    fs.writeFileSync(RUN_FILE, JSON.stringify({ runId, dataDir: process.env.SE_E2E_DATA_DIR }));
  }
  // the report is built right after the run finishes (report_ready)
  await expect.poll(() => reportReady(request, runId), { timeout: 120_000, message: "report.json ready" }).toBe(true);
  return runId;
}

const reportDoc = (page: Page) => page.locator(".report-doc");

/** Edition switch: a labelled radio group or tabs (TEST-PLAN §8). */
function editionControl(page: Page, edition: "client" | "technical"): Locator {
  const name = edition === "client" ? /^client\b/i : /^technical\b/i;
  return page.getByRole("radio", { name }).or(page.getByRole("tab", { name })).first();
}

async function switchEdition(page: Page, edition: "client" | "technical") {
  const control = editionControl(page, edition);
  await control.click();
  // kept in the URL: ?edition=technical; the client edition may also be the default (no parameter)
  const inUrl = () => new URL(page.url()).searchParams.get("edition");
  await expect
    .poll(() => (edition === "client" ? inUrl() === "client" || inUrl() === null : inUrl() === "technical"), { message: `edition=${edition} in the URL` })
    .toBe(true);
  await expect(reportDoc(page)).toHaveAttribute("data-edition", edition);
  const role = await control.getAttribute("role");
  if (role === "tab") await expect(control).toHaveAttribute("aria-selected", "true");
  else await expect(control).toBeChecked();
}

/** The branding form may sit in a collapsed panel; open it when the fields are hidden. */
async function openBranding(page: Page) {
  const field = page.getByLabel(/client name/i);
  if (!(await field.isVisible().catch(() => false))) {
    const opener = page.getByRole("button", { name: /branding/i }).or(page.locator("summary", { hasText: /branding/i })).first();
    await opener.click();
  }
  await expect(field).toBeVisible();
}

test("open the report from the dashboard after a Starter run", async ({ page, request }) => {
  const id = await ensureRun(request);
  await page.goto(`/runs/${id}`);
  await expect(page.locator(".pill.pill-completed")).toBeVisible();
  const open = page
    .getByRole("link", { name: /^(open |view )?report\b/i })
    .or(page.getByRole("button", { name: /^(open |view )?report\b/i }))
    .first();
  await expect(open).toBeVisible({ timeout: 60_000 });
  await open.click();
  await page.waitForURL(new RegExp(`/runs/${id}/report(\\?.*)?$`));
  await expect(reportDoc(page)).toBeVisible();
  await expect(reportDoc(page)).toContainText("127.0.0.1");
  await expect(page.locator(".state-error")).toHaveCount(0);
});

test("switch editions: the URL keeps the edition; the client edition hides technical ids", async ({ page, request }) => {
  const id = await ensureRun(request);
  await page.goto(`/runs/${id}/report`);
  await expect(reportDoc(page)).toBeVisible();

  await switchEdition(page, "technical");
  await expect(reportDoc(page)).toContainText("links:broken");
  await expect(reportDoc(page)).toContainText("smoke:http-error");

  await page.reload();
  await expect(reportDoc(page)).toHaveAttribute("data-edition", "technical");

  await switchEdition(page, "client");
  const html = await reportDoc(page).innerHTML();
  for (const id_ of ["links:broken", "smoke:http-error", "headers:no-https", "form-validation:required-not-enforced", "#signup-nv", "role=button[name="])
    expect(html.includes(id_), `client edition contains ${id_}`).toBe(false);

  await page.goto(`/runs/${id}/report?edition=technical`);
  await expect(reportDoc(page)).toHaveAttribute("data-edition", "technical");
  await expect(editionControl(page, "technical")).toBeVisible();
});

test("download every format: content types, sizes, and a real PDF download", async ({ page, request }) => {
  const id = await ensureRun(request);
  const links = new Map<string, { href: string; name: string }>(); // key: format|edition
  for (const edition of ["client", "technical"] as const) {
    await page.goto(`/runs/${id}/report?edition=${edition}`);
    await expect(reportDoc(page)).toHaveAttribute("data-edition", edition);
    const anchors = page.locator(`a[href*="/api/runs/${id}/report"][href*="format="]`);
    await expect.poll(() => anchors.count()).toBeGreaterThan(0);
    for (const a of await anchors.all()) {
      const href = (await a.getAttribute("href"))!;
      const u = new URL(href, "http://x");
      const format = u.searchParams.get("format")!;
      const ed = ["html", "pdf"].includes(format) ? u.searchParams.get("edition") ?? "?" : "";
      // accessible name says what it downloads
      const name = ((await a.getAttribute("aria-label")) || (await a.innerText())).trim();
      expect(name, `name of ${href}`).toMatch(/html|pdf|json|csv/i);
      links.set(`${format}|${ed}`, { href, name });
    }
  }
  const expected = ["html|client", "html|technical", "pdf|client", "pdf|technical", "json|", "csv-findings|", "csv-tests|"];
  expect([...links.keys()].sort()).toEqual(expected.sort());

  const TYPES: Record<string, [RegExp, number]> = {
    html: [/^text\/html/, 5_000],
    pdf: [/^application\/pdf/, 10_000],
    json: [/^application\/json/, 1_000],
    "csv-findings": [/^text\/csv/, 100],
    "csv-tests": [/^text\/csv/, 100],
  };
  for (const [key, { href }] of links) {
    const format = key.split("|")[0];
    const res = await page.request.get(href);
    expect(res.status(), href).toBe(200);
    expect(res.headers()["content-type"], href).toMatch(TYPES[format][0]);
    const body = await res.body();
    expect(body.length, `${href} size`).toBeGreaterThan(TYPES[format][1]);
    if (format === "pdf") expect(body.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    if (format === "json") expect(JSON.parse(body.toString("utf-8")).version).toBe(1);
    if (format === "html") expect(body.toString("utf-8").toLowerCase()).toContain("<!doctype html>");
    if (format.startsWith("csv")) expect(body.toString("utf-8").split(/\r?\n/)[0].split(",").length).toBeGreaterThanOrEqual(3);
  }

  // a real browser download of the client PDF
  await page.goto(`/runs/${id}/report?edition=client`);
  const pdfLink = page.locator(`a[href*="/api/runs/${id}/report"][href*="format=pdf"]`).first();
  const [download] = await Promise.all([page.waitForEvent("download"), pdfLink.click()]);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
  const file = await download.path();
  expect(fs.statSync(file!).size).toBeGreaterThan(10_000);
});

test("regenerate rebuilds the report", async ({ page, request }) => {
  const id = await ensureRun(request);
  await page.goto(`/runs/${id}/report`);
  await expect(reportDoc(page)).toBeVisible();
  const before = (await (await request.get(`/api/runs/${id}/report?format=json`)).json()).generatedAt;
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().includes(`/api/runs/${id}/report`) && r.request().method() === "POST"),
    page.getByRole("button", { name: /regenerate/i }).click(),
  ]);
  expect(res.status()).toBe(200);
  const after = (await (await request.get(`/api/runs/${id}/report?format=json`)).json()).generatedAt;
  expect(Date.parse(after)).toBeGreaterThan(Date.parse(before));
  await expect(reportDoc(page)).toBeVisible();
  await expect(page.locator(".state-error")).toHaveCount(0);
});

test("branding form: save, reflected on the client cover, kept after reload; oversized logo refused", async ({ page, request }) => {
  const id = await ensureRun(request);
  await page.goto(`/runs/${id}/report?edition=client`);
  await expect(reportDoc(page)).toBeVisible();
  await openBranding(page);

  // an oversized logo is refused in the browser (no request, a visible message)
  const big = Buffer.concat([TINY_PNG.subarray(0, 16), Buffer.alloc(250 * 1024, 7)]);
  await page.getByLabel(/logo/i).setInputFiles({ name: "big.png", mimeType: "image/png", buffer: big });
  await expect(page.getByText(/200\s?kB|too (large|big)/i).first()).toBeVisible();

  await page.getByLabel(/client name/i).fill("E2E Bakery Ltd");
  await page.getByLabel(/prepared by/i).fill("QA Studio");
  await page.getByLabel(/intro/i).fill("Automated checks of your website, prepared for the December review.");
  await page.getByLabel(/logo/i).setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: TINY_PNG });
  await expect(page.locator('img[src^="data:image/png"], img[src^="blob:"]').first(), "logo preview").toBeVisible();

  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().includes(`/api/runs/${id}/report/branding`) && r.request().method() === "PUT"),
    page.getByRole("button", { name: /^save( branding)?$/i }).click(),
  ]);
  expect(res.status()).toBe(200);

  await expect(reportDoc(page)).toContainText("E2E Bakery Ltd");
  await expect(reportDoc(page)).toContainText("QA Studio");
  await expect(reportDoc(page).locator("img").first()).toBeVisible();
  await page.reload();
  await expect(reportDoc(page)).toHaveAttribute("data-edition", "client");
  await expect(reportDoc(page)).toContainText("E2E Bakery Ltd");
  const saved = await (await request.get(`/api/runs/${id}/report/branding`)).json();
  expect(JSON.stringify(saved)).toContain("E2E Bakery Ltd");
});

test("axe: 0 violations of any level on the report, both editions × light/dark × 1400px/390px", async ({ page, request }) => {
  const id = await ensureRun(request);
  const problems: string[] = [];
  for (const edition of ["client", "technical"] as const)
    for (const scheme of ["light", "dark"] as const)
      for (const width of [1400, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(`/runs/${id}/report?edition=${edition}`);
        await expect(reportDoc(page)).toHaveAttribute("data-edition", edition);
        await page.waitForLoadState("networkidle");
        const res = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
        for (const v of res.violations)
          problems.push(`[${edition} ${scheme} ${width}px] ${v.impact} ${v.id}: ${v.help} — ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
      }
  expect(problems).toEqual([]);
});

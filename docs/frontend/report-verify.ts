// Phase 3 frontend verification: the in-app report page (/runs/<id>/report) and the
// dashboard's Report button, against a running app with every report API mocked.
//
//   SE_DATA_DIR=$(mktemp -d) npx next build && npx next start -p 3202   (or npx next dev -p 3202)
//   npx tsx docs/frontend/report-verify.ts [baseUrl]
//
// Covers: edition switch (URL, reload, keyboard), every download URL, Regenerate, the branding
// form (load, client-side validation, SVG / oversized / fake-PNG logos, preview, PUT body,
// server 400 mapped to fields), keyboard paths, the loading / not-finished / building /
// failed / 409 / 500 states, the follow-up wait for report_ready, the dashboard Report
// button, console errors, 390px horizontal scroll, and axe (all rules) in light and dark.
// Writes docs/frontend/report-verification.txt and screenshots in docs/frontend/screenshots/.
import fs from "fs";
import path from "path";
import { chromium, type Browser, type BrowserContext, type Page, type Route } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { SAMPLE_RUN_ID, sampleRun } from "../../tests/fixtures/results";
import { sampleBranding, sampleReport } from "../../tests/fixtures/results/report";
import type { RunState } from "../../src/lib/runs/types";
import type { ReportModel } from "../../src/lib/report/types";

const BASE = process.argv[2] ?? "http://localhost:3202";
const OUT = path.join(__dirname, "screenshots");
fs.mkdirSync(OUT, { recursive: true });

const lines: string[] = [];
const problems: string[] = [];
const ok = (cond: boolean, msg: string) => {
  lines.push(`${cond ? "OK  " : "FAIL"} ${msg}`);
  if (!cond) problems.push(msg);
};

// ---------- mock API ----------

interface MockOptions {
  run?: RunState;
  /** Events replayed by the first stream (since=0); later follow-up streams get `followUp`. */
  events?: object[];
  followUp?: object[];
  /** Status for GET …/report?format=json (200 = the model). */
  reportStatus?: number;
  model?: ReportModel;
  brandingPut400?: boolean;
}

interface Calls {
  downloads: string[];
  posts: number;
  jsonGets: number;
  brandingPuts: unknown[];
  eventStreams: string[];
}

const sse = (events: object[], end: boolean) =>
  events.map((e) => `id: ${(e as { seq: number }).seq}\ndata: ${JSON.stringify(e)}\n\n`).join("") + (end ? "event: end\ndata: {}\n\n" : "");

const ev = (seq: number, payload: object, ts = sampleRun.finishedAt!) => ({ seq, ts, ...payload });

async function mock(ctx: BrowserContext, opts: MockOptions = {}): Promise<Calls> {
  const calls: Calls = { downloads: [], posts: 0, jsonGets: 0, brandingPuts: [], eventStreams: [] };
  const run = opts.run ?? sampleRun;
  const model = opts.model ?? sampleReport;
  let branding = { ...sampleBranding };
  const base = `/api/runs/${SAMPLE_RUN_ID}`;
  await ctx.route(/\/api\/runs\//, async (r: Route) => {
    const req = r.request();
    const url = new URL(req.url());
    const p = url.pathname;
    if (p === base) return r.fulfill({ json: { run } });
    if (p === `${base}/events`) {
      calls.eventStreams.push(url.search);
      const since = Number(url.searchParams.get("since") ?? 0);
      if (since === 0) return r.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: sse(opts.events ?? [ev(1, { type: "run_status", status: run.status })], true) });
      const follow = opts.followUp ?? [];
      return r.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: sse(follow, follow.length === 0) });
    }
    if (p.startsWith(`${base}/files/`)) {
      return r.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#efeeea"/></svg>' });
    }
    if (p === `${base}/report/branding`) {
      if (req.method() === "PUT") {
        const body = JSON.parse(req.postData() ?? "{}");
        calls.brandingPuts.push(body);
        if (opts.brandingPut400) return r.fulfill({ status: 400, json: { error: "Invalid branding", errors: ["clientName: String must contain at most 200 character(s)", "Something else went wrong"] } });
        branding = body;
        return r.fulfill({ json: body });
      }
      return r.fulfill({ json: branding });
    }
    if (p === `${base}/report`) {
      if (req.method() === "POST") {
        calls.posts++;
        return r.fulfill({ json: { generatedAt: new Date().toISOString() } });
      }
      if (url.searchParams.get("download") === "1") {
        calls.downloads.push(url.search);
        const f = url.searchParams.get("format");
        const ext = f === "pdf" ? "pdf" : f === "json" ? "json" : f?.startsWith("csv") ? "csv" : "html";
        return r.fulfill({ status: 200, headers: { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="report.${ext}"` }, body: "sample" });
      }
      calls.jsonGets++;
      const status = opts.reportStatus ?? 200;
      if (status !== 200) return r.fulfill({ status, json: { error: status === 409 ? "The run is still running" : status === 404 ? "Run not found" : "Report build crashed" } });
      return r.fulfill({ json: model });
    }
    if (p.startsWith(`${base}/actions/`) || p === `${base}/graph`) return r.fulfill({ status: 404, json: { error: "not mocked" } });
    return r.fulfill({ status: 404, json: { error: `unmocked ${p}` } });
  });
  return calls;
}

// ---------- helpers ----------

const DELIBERATE = /status of (400|404|409|500)/;
function watch(page: Page, label: string) {
  page.on("console", (m) => {
    if (m.type() === "error" && !DELIBERATE.test(m.text())) problems.push(`[${label}] console error: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`[${label}] page error: ${e.message}`));
}

/** Waits (up to 5 s) for the locator to be visible; false when it never shows. */
const shows = (l: import("playwright").Locator) => l.waitFor({ timeout: 5000 }).then(() => true, () => false);

async function noHScroll(page: Page, label: string) {
  const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  ok(sw <= iw, `${label}: no horizontal scroll (scrollWidth ${sw}, innerWidth ${iw})`);
}

async function axe(page: Page, label: string) {
  const res = await new AxeBuilder({ page }).analyze();
  const v = res.violations;
  ok(v.length === 0, `axe ${label}: ${v.length} violations${v.length ? ` (${v.map((x) => `${x.id}×${x.nodes.length}`).join(", ")})` : ""}`);
  for (const x of v) for (const n of x.nodes.slice(0, 3)) lines.push(`       ${x.id}: ${n.target.join(" ")} ${n.failureSummary?.split("\n")[1] ?? ""}`);
}

const reportUrl = (q = "") => `${BASE}/runs/${SAMPLE_RUN_ID}/report${q}`;
const desktop = { viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 };
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 };

// Test images: a real 1×1 PNG, a PNG header padded past 200 kB, a GIF renamed .png, an SVG.
const PNG_1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const PNG_BIG = Buffer.concat([PNG_1x1, Buffer.alloc(210 * 1024, 7)]);
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64");
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

async function waitDoc(page: Page, edition: string) {
  await page.locator(`.report-doc[data-edition="${edition}"]`).waitFor({ timeout: 20_000 });
}

// ---------- scenarios ----------

async function editionsAndDownloads(browser: Browser) {
  const ctx = await browser.newContext({ ...desktop, acceptDownloads: true });
  const calls = await mock(ctx, { events: [ev(1, { type: "run_status", status: "completed" }), ev(2, { type: "report_ready", generatedAt: sampleReport.generatedAt })] });
  const page = await ctx.newPage();
  watch(page, "report");
  await page.goto(reportUrl(), { waitUntil: "networkidle" });
  await waitDoc(page, "client");
  ok(true, "report page renders ReportDocument (client edition by default)");
  ok((await page.locator("h1").count()) === 1, `exactly one h1 on the report page (found ${await page.locator("h1").count()})`);
  ok((await page.locator('a.rp-edition[aria-current="true"]').textContent()) === "Client", "Client edition link is aria-current");
  await page.screenshot({ path: path.join(OUT, "report-client.png"), fullPage: true });

  await page.getByRole("link", { name: "Technical", exact: true }).click();
  await page.waitForURL(/edition=technical/);
  await waitDoc(page, "technical");
  ok(page.url().includes("edition=technical"), `edition switch writes the URL (${new URL(page.url()).search})`);
  const announce = await page.locator("p.visually-hidden[role=status]").textContent();
  ok(/technical edition/.test(announce ?? ""), `edition change announced ("${announce}")`);
  await page.reload({ waitUntil: "networkidle" });
  await waitDoc(page, "technical");
  ok(true, "technical edition kept across a reload");
  ok(calls.jsonGets >= 1, `report model fetched with GET …/report?format=json (${calls.jsonGets}×)`);

  // Keyboard: Tab from the back link to the Client edition link, Enter switches.
  await page.locator(".rp-back a").focus();
  const order: string[] = [];
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    order.push(await page.evaluate(() => (document.activeElement as HTMLElement)?.innerText?.trim().split("\n")[0] ?? ""));
  }
  ok(order.slice(0, 4).join(" | ") === "Edit branding | Regenerate | Client | Technical", `tab order: ${order.join(" | ")}`);
  await page.locator('a.rp-edition:has-text("Client")').focus();
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => !u.search.includes("edition=technical"));
  await waitDoc(page, "client");
  ok(true, "Enter on the focused Client link switches back (URL without ?edition)");

  // Every download: the browser downloads from the right URL.
  const expected = [
    "?format=html&edition=client&download=1",
    "?format=pdf&edition=client&download=1",
    "?format=html&edition=technical&download=1",
    "?format=pdf&edition=technical&download=1",
    "?format=json&edition=technical&download=1",
    "?format=csv-findings&edition=technical&download=1",
    "?format=csv-tests&edition=technical&download=1",
  ];
  const links = page.locator("a.rp-download");
  ok((await links.count()) === expected.length, `${await links.count()} download links`);
  for (let i = 0; i < expected.length; i++) {
    const [dl] = await Promise.all([page.waitForEvent("download"), links.nth(i).click()]);
    const name = (await links.nth(i).textContent())?.trim();
    ok(new URL(dl.url()).search === expected[i], `download "${name}" → ${new URL(dl.url()).pathname}${new URL(dl.url()).search} (${dl.suggestedFilename()})`);
  }
  // (Browser downloads bypass context routes, so the URL is checked on the download event above.)

  // Regenerate → POST, then the model is fetched again.
  const before = calls.jsonGets;
  await page.getByRole("button", { name: "Regenerate" }).click();
  await page.locator("p.visually-hidden[role=status]", { hasText: "Report regenerated" }).waitFor();
  ok(calls.posts === 1 && calls.jsonGets === before + 1, `Regenerate: POST …/report (${calls.posts}×), model refetched (${calls.jsonGets - before}×)`);

  // axe, light + dark, both editions.
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const edition of ["client", "technical"] as const) {
      await page.goto(reportUrl(edition === "technical" ? "?edition=technical" : ""), { waitUntil: "networkidle" });
      await waitDoc(page, edition);
      await axe(page, `report ${edition} ${scheme} 1400px`);
    }
  }
  await page.screenshot({ path: path.join(OUT, "report-technical-dark.png"), fullPage: true });
  await ctx.close();
}

async function brandingForm(browser: Browser) {
  const ctx = await browser.newContext(desktop);
  const calls = await mock(ctx);
  const page = await ctx.newPage();
  watch(page, "branding");
  await page.goto(reportUrl(), { waitUntil: "networkidle" });
  await waitDoc(page, "client");

  const toggle = page.locator('button[aria-controls="rp-branding-panel"]');
  await toggle.focus();
  await page.keyboard.press("Enter");
  ok((await toggle.getAttribute("aria-expanded")) === "true", "Edit branding opens with Enter (aria-expanded=true)");
  const client = page.getByLabel("Client name");
  await client.waitFor();
  ok((await client.inputValue()) === sampleBranding.clientName, `form loads the saved branding (client name "${await client.inputValue()}")`);

  // Too long: error shown as you type, aria-invalid, submit blocked and focus moved.
  await client.fill("x".repeat(201));
  const err = page.locator(".field-error").first();
  ok((await err.textContent())?.includes("limit is 200") === true, `201-character client name: "${await err.textContent()}"`);
  ok((await client.getAttribute("aria-invalid")) === "true", "client name aria-invalid=true");
  const describedBy = (await client.getAttribute("aria-describedby")) ?? "";
  ok(describedBy.split(" ").includes((await err.getAttribute("id")) ?? "-"), "error linked with aria-describedby");
  await page.getByLabel("Introduction").fill("y".repeat(1001));
  ok(await shows(page.locator(".field-error", { hasText: "limit is 1,000" })), "1,001-character intro rejected");
  await page.getByRole("button", { name: "Save branding" }).click();
  ok(calls.brandingPuts.length === 0, "invalid form is not sent");
  ok(await page.evaluate(() => document.activeElement?.getAttribute("aria-invalid") === "true" && (document.activeElement as HTMLInputElement).value.length === 201), "focus moves to the first invalid field");
  await client.fill("Example Co. (renamed)");
  await page.getByLabel("Introduction").fill("A short intro.");
  ok((await page.locator(".field-error").count()) === 0, "errors clear once fixed");

  // Logo checks.
  const logo = page.getByLabel("Logo");
  await logo.setInputFiles({ name: "logo.svg", mimeType: "image/svg+xml", buffer: SVG });
  ok(await shows(page.locator(".field-error", { hasText: "SVG logos aren't accepted" })), "SVG logo rejected");
  ok((await logo.getAttribute("aria-invalid")) === "true", "logo aria-invalid=true");
  await logo.setInputFiles({ name: "big.png", mimeType: "image/png", buffer: PNG_BIG });
  ok(await shows(page.locator(".field-error", { hasText: "the limit is 200 kB" })), `${Math.ceil(PNG_BIG.length / 1024)} kB PNG rejected`);
  await logo.setInputFiles({ name: "fake.png", mimeType: "image/png", buffer: GIF });
  ok(await shows(page.locator(".field-error", { hasText: "isn't a PNG or JPEG" })), "GIF renamed to .png rejected (content sniffed)");
  await page.getByRole("button", { name: "Save branding" }).click();
  ok(calls.brandingPuts.length === 0 && (await page.evaluate(() => document.activeElement?.getAttribute("type"))) === "file", "save blocked while the logo is invalid; focus on the file input");
  await logo.setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG_1x1 });
  const preview = page.locator(".rp-logo-preview img");
  await preview.waitFor();
  ok((await preview.getAttribute("alt")) === "Logo preview: logo.png", `preview shown (alt "${await preview.getAttribute("alt")}")`);
  await page.locator("#rp-branding-panel").screenshot({ path: path.join(OUT, "report-branding.png") });

  const gets = calls.jsonGets;
  await page.getByRole("button", { name: "Save branding" }).click();
  await page.locator(".saved").waitFor();
  const put = calls.brandingPuts[0] as Record<string, string>;
  ok(put?.clientName === "Example Co. (renamed)" && put.intro === "A short intro." && put.preparedBy === sampleBranding.preparedBy, "PUT body has the text fields");
  ok(/^data:image\/png;base64,/.test(put?.logoDataUrl ?? ""), `PUT body logo is a PNG data URL (${(put?.logoDataUrl ?? "").slice(0, 30)}…)`);
  await page.waitForTimeout(300);
  ok(calls.jsonGets > gets, "report reloaded after saving the branding");

  // Remove logo → focus returns to the file input; the next PUT has no logo.
  await page.getByRole("button", { name: "Remove logo" }).click();
  ok((await page.evaluate(() => document.activeElement?.getAttribute("type"))) === "file", "Remove logo moves focus to the file input");
  await page.getByRole("button", { name: "Save branding" }).click();
  await page.waitForTimeout(300);
  ok(!("logoDataUrl" in ((calls.brandingPuts[1] as object) ?? {})), "PUT after Remove logo has no logoDataUrl");

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await client.fill("z".repeat(250)); // an error state on screen for axe
    await axe(page, `branding form (with an error) ${scheme}`);
  }
  await client.fill("Example Co.");

  // Close returns focus to the toggle.
  await page.getByRole("button", { name: "Close" }).click();
  ok(await page.evaluate(() => document.activeElement?.textContent === "Edit branding"), "Close returns focus to Edit branding");
  await ctx.close();

  // Server 400 → errors mapped to the field + a general list.
  const ctx2 = await browser.newContext(desktop);
  await mock(ctx2, { brandingPut400: true });
  const p2 = await ctx2.newPage();
  watch(p2, "branding-400");
  await p2.goto(reportUrl(), { waitUntil: "networkidle" });
  await waitDoc(p2, "client");
  await p2.getByRole("button", { name: "Edit branding" }).click();
  await p2.getByLabel("Client name").waitFor();
  await p2.getByRole("button", { name: "Save branding" }).click();
  await p2.locator(".error-box[role=alert]").waitFor();
  ok((await p2.locator(".field-error").first().textContent())?.includes("at most 200") === true, `server 400 shown on the field: "${await p2.locator(".field-error").first().textContent()}"`);
  ok((await p2.locator(".error-box").textContent())?.includes("Something else went wrong") === true, "server 400 general error listed");
  await ctx2.close();
}

async function states(browser: Browser) {
  // Run still going.
  {
    const ctx = await browser.newContext(desktop);
    const running: RunState = { ...sampleRun, status: "running", finishedAt: undefined, actions: sampleRun.actions.map((a, i) => (i > 4 ? { ...a, status: "pending" as const, finishedAt: undefined, summary: undefined } : a)) };
    const calls = await mock(ctx, { run: running, events: [ev(1, { type: "run_status", status: "running" })] });
    const page = await ctx.newPage();
    watch(page, "state-running");
    // Keep the stream open-ish: the mock ends it, but run_status stays "running" in the fetched state.
    await page.goto(reportUrl(), { waitUntil: "networkidle" });
    await page.locator(".state-empty", { hasText: "hasn't finished yet" }).waitFor();
    ok(calls.jsonGets === 0, "running run: not-finished state, report not requested");
    ok((await page.locator("h1").textContent())?.startsWith("Report for") === true, "state pages have an h1");
    await axe(page, "state: run not finished");
    await page.screenshot({ path: path.join(OUT, "report-not-finished.png") });
    await ctx.close();
  }
  // Report failed (report_ready.error) → Try again → POST → document.
  {
    const ctx = await browser.newContext(desktop);
    const calls = await mock(ctx, { events: [ev(1, { type: "run_status", status: "completed" }), ev(2, { type: "report_ready", generatedAt: sampleReport.generatedAt, error: "Chromium failed to launch" })] });
    const page = await ctx.newPage();
    watch(page, "state-failed");
    await page.goto(reportUrl(), { waitUntil: "networkidle" });
    await page.locator(".state-error", { hasText: "could not be built" }).waitFor();
    ok((await page.locator(".rp-error-detail").textContent()) === "Chromium failed to launch", "failed state shows report_ready.error");
    ok(calls.jsonGets === 0, "failed state doesn't request the model");
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await axe(page, `state: report failed ${scheme}`);
    }
    await page.emulateMedia({ colorScheme: "light" });
    await page.screenshot({ path: path.join(OUT, "report-failed.png") });
    await page.getByRole("button", { name: "Try again" }).click();
    await waitDoc(page, "client");
    ok(calls.posts === 1, "Try again regenerates (POST) and shows the report");
    await ctx.close();
  }
  // Finished moments ago, no report_ready yet → building → follow-up stream brings it.
  {
    const ctx = await browser.newContext(desktop);
    const now = new Date().toISOString();
    const fresh: RunState = { ...sampleRun, finishedAt: now };
    const calls = await mock(ctx, {
      run: fresh,
      events: [ev(1, { type: "run_status", status: "completed" }, now)],
      followUp: [ev(2, { type: "report_ready", generatedAt: now }, new Date().toISOString())],
    });
    const page = await ctx.newPage();
    watch(page, "state-building");
    await page.goto(reportUrl());
    await page.locator(".state-loading", { hasText: "building the report" }).waitFor();
    ok(true, "just-finished run without report_ready: 'building the report' state");
    await waitDoc(page, "client");
    ok(calls.eventStreams.some((s) => s.includes("since=1")), `report_ready picked up by a follow-up stream (${calls.eventStreams.join(", ")})`);
    const announce = await page.locator("p.visually-hidden[role=status]").textContent();
    ok(announce === "The report is ready.", `report_ready announced ("${announce}")`);
    await ctx.close();
  }
  // Older run with no report_ready at all → fetched on demand; 409 → not finished; 500 → error + Retry.
  for (const status of [200, 409, 500]) {
    const ctx = await browser.newContext(desktop);
    const calls = await mock(ctx, { reportStatus: status });
    const page = await ctx.newPage();
    watch(page, `state-${status}`);
    await page.goto(reportUrl(), { waitUntil: "networkidle" });
    if (status === 200) {
      await waitDoc(page, "client");
      ok(true, "older run without report_ready: report fetched on demand");
    } else if (status === 409) {
      await page.locator(".state-empty", { hasText: "hasn't finished yet" }).waitFor();
      ok(true, "GET 409 → not-finished state");
    } else {
      await page.locator(".state-error", { hasText: "Couldn't load the report" }).waitFor();
      const n = calls.jsonGets;
      await page.getByRole("button", { name: "Retry" }).click();
      await page.waitForTimeout(300);
      ok(calls.jsonGets === n + 1, "GET 500 → error state; Retry fetches again");
      await axe(page, "state: load error");
    }
    await ctx.close();
  }
}

async function phoneWidth(browser: Browser) {
  const ctx = await browser.newContext(phone);
  await mock(ctx);
  const page = await ctx.newPage();
  watch(page, "report@390");
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const edition of ["client", "technical"] as const) {
      await page.goto(reportUrl(edition === "technical" ? "?edition=technical" : ""), { waitUntil: "networkidle" });
      await waitDoc(page, edition);
      await noHScroll(page, `report ${edition} ${scheme} @390`);
      await axe(page, `report ${edition} ${scheme} 390px`);
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.getByRole("button", { name: "Edit branding" }).click();
  await page.getByLabel("Client name").waitFor();
  await page.getByLabel("Logo").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG_1x1 });
  await page.locator(".rp-logo-preview img").waitFor();
  await noHScroll(page, "report with branding form open @390");
  await axe(page, "branding form 390px");
  await page.screenshot({ path: path.join(OUT, "report-390.png"), fullPage: true });
  await ctx.close();
}

async function dashboard(browser: Browser) {
  const cases: { label: string; events: object[]; run?: RunState; expect: "button" | "building" | "failed" }[] = [
    { label: "report ready", events: [ev(1, { type: "run_status", status: "completed" }), ev(2, { type: "report_ready", generatedAt: sampleReport.generatedAt })], expect: "button" },
    { label: "older run, no report_ready", events: [ev(1, { type: "run_status", status: "completed" })], expect: "button" },
    { label: "report failed", events: [ev(1, { type: "run_status", status: "completed" }), ev(2, { type: "report_ready", generatedAt: sampleReport.generatedAt, error: "Chromium failed to launch" })], expect: "failed" },
    { label: "just finished", events: [ev(1, { type: "run_status", status: "completed" })], run: { ...sampleRun, finishedAt: new Date().toISOString() }, expect: "building" },
  ];
  for (const c of cases) {
    const ctx = await browser.newContext(desktop);
    await mock(ctx, { run: c.run, events: c.events });
    const page = await ctx.newPage();
    watch(page, `dashboard ${c.label}`);
    await page.goto(`${BASE}/runs/${SAMPLE_RUN_ID}`, { waitUntil: "networkidle" });
    await page.locator(".run-title h1").waitFor();
    if (c.expect === "building") {
      ok(await page.locator(".run-controls", { hasText: "Building report…" }).isVisible(), `dashboard (${c.label}): "Building report…"`);
    } else {
      await page.locator("a.rx-report-button").waitFor({ timeout: 10_000 });
      const href = await page.locator("a.rx-report-button").getAttribute("href");
      ok(href === `/runs/${SAMPLE_RUN_ID}/report`, `dashboard (${c.label}): Report button → ${href}`);
      if (c.expect === "failed") ok(await page.locator(".warning-box", { hasText: "could not be built" }).isVisible(), "dashboard shows the report failure notice");
      if (c.label === "report ready") {
        await axe(page, "dashboard with Report button");
        await page.locator(".run-header").screenshot({ path: path.join(OUT, "dashboard-report-button.png") });
        await page.locator("a.rx-report-button").click();
        await page.waitForURL(/\/report$/);
        await waitDoc(page, "client");
        ok(true, "Report button opens the report page");
      }
    }
    await ctx.close();
  }
}

async function main() {
  const browser = await chromium.launch();
  try {
    await editionsAndDownloads(browser);
    await brandingForm(browser);
    await states(browser);
    await phoneWidth(browser);
    await dashboard(browser);
  } catch (err) {
    problems.push(`script error: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
  } finally {
    await browser.close();
  }
  const text = [...lines, "", problems.length ? `PROBLEMS (${problems.length}):\n${problems.map((p) => `- ${p}`).join("\n")}` : "No problems: no console errors, no page errors, no horizontal scroll at 390px, axe clean."].join("\n");
  fs.writeFileSync(path.join(__dirname, "report-verification.txt"), text + "\n");
  console.log(text);
  process.exit(problems.length ? 1 : 0);
}

main();

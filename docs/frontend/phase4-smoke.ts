// Phase 4 frontend smoke check (MVP): Settings → import a login session → New run "Log in
// with" selector → run dashboard map with flow edges → "Save path as flow" dialog, plus the
// flows / negative paths / fuzz tabs. The Phase 4 APIs are mocked with tests/fixtures/results.
//
//   SE_DATA_DIR=$(mktemp -d) npx next start -p 3202     # after npx next build
//   npx tsx docs/frontend/phase4-smoke.ts [baseUrl]
import fs from "fs";
import path from "path";
import { chromium, type BrowserContext, type Page } from "playwright";
import type { RunState } from "../../src/lib/runs/types";
import type { AuthProfileMeta } from "../../src/lib/auth/types";
import {
  APP_PAGES,
  SAMPLE_RUN_ID,
  flowTestsResult,
  flowsResult,
  fuzzResult,
  negativePathsResult,
  phase4Catalog,
  sampleAuthProfiles,
  sampleCatalog,
  sampleFlowGraph,
  sampleRun,
  sampleSettings,
} from "../../tests/fixtures/results";

const BASE = process.argv[2] ?? "http://localhost:3202";
const OUT = path.join(__dirname, "screenshots");
fs.mkdirSync(OUT, { recursive: true });

const problems: string[] = [];
const log: string[] = [];
const check = (ok: boolean, what: string) => {
  log.push(`${ok ? "OK  " : "FAIL"} ${what}`);
  if (!ok) problems.push(what);
};

function watch(page: Page, label: string) {
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`[${label}] console error: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`[${label}] page error: ${e.message}`));
}

const results: Record<string, unknown> = { flows: flowsResult, "flow-tests": flowTestsResult, "negative-paths": negativePathsResult, fuzz: fuzzResult };
const t = (min: number) => `2026-12-01T10:${String(min).padStart(2, "0")}:00.000Z`;
const run: RunState = {
  ...sampleRun,
  url: APP_PAGES["qa-app-dashboard"].url,
  settings: { ...sampleRun.settings, authProfile: "qa-demo" },
  actions: [
    ...sampleRun.actions.filter((a) => a.id === "discover" || a.id === "extract"),
    ...phase4Catalog.map((c, i) => ({
      id: c.id,
      label: c.label,
      kind: "site" as const,
      risk: "interactive" as const,
      autoIncluded: false,
      options: {},
      status: "succeeded" as const,
      startedAt: t(i),
      finishedAt: t(i + 1),
      summary: (results[c.id] as { summary: RunState["actions"][number]["summary"] }).summary,
    })),
  ],
};

async function mockApi(ctx: BrowserContext) {
  const profiles: AuthProfileMeta[] = [...sampleAuthProfiles];
  const posts: { url: string; body: any }[] = [];
  await ctx.route("**/api/actions", (r) => r.fulfill({ json: { actions: [...sampleCatalog.actions, ...phase4Catalog] } }));
  await ctx.route("**/api/settings", (r) => r.fulfill({ json: sampleSettings }));
  await ctx.route("**/api/auth-profiles", (r) => r.fulfill({ json: { profiles } }));
  await ctx.route("**/api/auth-profiles/import", (r) => {
    const body = JSON.parse(r.request().postData() ?? "{}");
    posts.push({ url: "import", body });
    const cookies = body.storageState?.cookies ?? body.cookies ?? [];
    const meta: AuthProfileMeta = { name: body.name, createdAt: new Date().toISOString(), source: "imported", origins: ["http://127.0.0.1:4173"], cookieCount: cookies.length };
    profiles.push(meta);
    return r.fulfill({ json: meta });
  });
  await ctx.route("**/api/auth-profiles/*", (r) => {
    if (r.request().method() !== "DELETE") return r.fallback();
    const name = decodeURIComponent(r.request().url().split("/").pop()!);
    profiles.splice(profiles.findIndex((p) => p.name === name), 1);
    return r.fulfill({ json: { deleted: name } });
  });
  await ctx.route("**/api/flows", (r) => {
    const body = JSON.parse(r.request().postData() ?? "{}");
    posts.push({ url: "flows", body });
    return r.fulfill({ status: 201, json: { flow: { id: "saved-1", ...body, createdAt: new Date().toISOString(), source: "saved" } } });
  });
  await ctx.route("**/api/runs", (r) => {
    posts.push({ url: "runs", body: JSON.parse(r.request().postData() ?? "{}") });
    return r.fulfill({ json: { runId: SAMPLE_RUN_ID } });
  });
  const base = `**/api/runs/${SAMPLE_RUN_ID}`;
  await ctx.route(base, (r) => r.fulfill({ json: { run } }));
  await ctx.route(`${base}/events*`, (r) => r.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: "event: end\ndata: {}\n\n" }));
  await ctx.route(`${base}/graph*`, (r) => r.fulfill({ json: sampleFlowGraph }));
  await ctx.route(`${base}/files/**`, (r) =>
    r.request().url().endsWith(".json")
      ? r.fulfill({ json: { runId: SAMPLE_RUN_ID, seedUrl: run.url, crawledAt: run.createdAt, pages: [] } })
      : r.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#efeeea"/></svg>' })
  );
  await ctx.route(`${base}/actions/*`, (r) => {
    const id = r.request().url().split("/").pop()!;
    if (id === "discover") return r.fulfill({ json: { actionId: id, summary: run.actions[0].summary, findings: [], data: { discovery: { robots: null, sitemaps: [], sitemapUrls: 0, sitemapTruncated: false }, pagesFromSitemap: 0, skippedCount: 0 } } });
    if (id === "extract") return r.fulfill({ json: { actionId: id, summary: run.actions[1].summary, findings: [], data: { pages: {}, totals: { pages: 0, forms: 0, fields: 0, buttons: 0, links: 0, globalElements: 0 } } } });
    return results[id] ? r.fulfill({ json: results[id] }) : r.fulfill({ status: 404, json: { error: "No result" } });
  });
  return posts;
}

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const posts = await mockApi(ctx);
  const page = await ctx.newPage();
  watch(page, "phase4");
  try {
    // ---- Settings → Login sessions → import ----
    await page.goto(`${BASE}/settings`, { waitUntil: "networkidle" });
    const sessions = page.locator("#login-sessions");
    await sessions.getByRole("rowheader", { name: "qa-demo" }).waitFor();
    check(true, "Settings lists the saved login sessions");
    await sessions.getByLabel("Name").first().fill("fixture-app");
    await sessions.getByLabel("Paste storageState or cookies JSON").fill(JSON.stringify({ cookies: [{ name: "qa_session", value: "demo-session", domain: "127.0.0.1", path: "/" }], origins: [] }));
    const preview = await sessions.locator("#import-preview").textContent();
    check(!!preview?.includes("1 cookie for 127.0.0.1") && !preview.includes("demo-session"), `import preview summarises without values: "${preview}"`);
    await sessions.getByRole("button", { name: "Import session" }).click();
    await sessions.getByRole("rowheader", { name: "fixture-app" }).waitFor();
    check(posts.some((p) => p.url === "import" && p.body.name === "fixture-app" && p.body.storageState), "import POSTs { name, storageState }");
    const shown = await page.locator("body").innerText();
    check(!shown.includes("demo-session"), "no cookie value is displayed after import");
    check(await sessions.getByText("A browser window opens on this computer").isVisible(), "record form shows the browser-window note");
    await page.screenshot({ path: path.join(OUT, "phase4-settings-login-sessions.png"), fullPage: true });

    // ---- New run: Log in with + presets ----
    await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
    await page.getByLabel("URL").fill(APP_PAGES["qa-app-dashboard"].url);
    const select = page.getByLabel("Log in with");
    const options = await select.locator("option").allTextContents();
    check(options.some((o) => o.startsWith("fixture-app")) && options[0].startsWith("None"), `Log in with offers None + profiles: ${options.join(" | ")}`);
    await select.selectOption("qa-demo");
    await page.getByRole("button", { name: "Functional + flows" }).click();
    for (const label of ["Capture flows (state graph)", "Flow tests", "Negative paths"]) {
      check(await page.getByRole("checkbox", { name: label }).isChecked(), `Functional + flows selects ${label}`);
    }
    check(!(await page.getByRole("checkbox", { name: "Fuzzing" }).isChecked()), "Functional + flows leaves fuzzing out");
    await page.getByRole("button", { name: "Everything", exact: true }).click();
    check(await page.getByRole("checkbox", { name: "Fuzzing" }).isChecked(), "Everything includes fuzzing");
    check((await page.locator(".action-card.planned", { hasText: "Fuzzing" }).count()) === 0, "built actions are no longer greyed out as planned");
    await page.getByText("I own this site or have permission to test it.").click();
    await page.getByText("Allow form submissions on this site").isVisible();
    await page.screenshot({ path: path.join(OUT, "phase4-new-run.png"), fullPage: false });
    await page.getByRole("button", { name: "Start run" }).click();
    await page.waitForURL(`**/runs/${SAMPLE_RUN_ID}`);
    const runBody = posts.find((p) => p.url === "runs")?.body;
    check(runBody?.settings?.authProfile === "qa-demo", `POST /api/runs sends settings.authProfile = ${runBody?.settings?.authProfile}`);

    // ---- Map with flow edges, details, save flow ----
    await page.goto(`${BASE}/runs/${SAMPLE_RUN_ID}`, { waitUntil: "networkidle" });
    await page.getByRole("tab", { name: /^Map/ }).click();
    await page.locator(".graph-canvas canvas").first().waitFor();
    await page.waitForTimeout(600);
    check(await page.getByText("skipped as dangerous (⊘)").isVisible(), "map legend shows click / submit / dangerous edges");
    const flowEdges = await page.evaluate(() => {
      const el = document.querySelector(".graph-canvas") as any;
      return el?._cyreg?.cy?.edges("[?flow]").length ?? -1;
    });
    check(flowEdges === -1 || flowEdges >= 8, `cytoscape draws the flow edges (${flowEdges === -1 ? "not inspectable" : flowEdges})`);
    await page.getByLabel("Show details for").selectOption("qa-app-dashboard");
    const details = page.locator(".node-details");
    await details.getByRole("heading", { name: "Interactions (3)" }).waitFor();
    check(await details.locator(".rx-danger-note").isVisible(), "dashboard details explain the skipped “Sign out” in red");
    await details.getByRole("button", { name: "Click “Open help”" }).click();
    check(await page.locator(".node-details").getByRole("heading", { name: "Network calls (0)" }).isVisible(), "edge details show the action and network calls");
    await page.getByLabel("Show details for").selectOption("qa-app-shop");
    await page.locator(".node-details").getByRole("button", { name: "Click “Add to cart”" }).click();
    check(await page.locator(".node-details").getByText("blocked by the request guard").isVisible(), "blocked POST shown on the Add to cart edge");
    await page.locator(".map-layout").screenshot({ path: path.join(OUT, "phase4-map-flows.png") });

    await page.getByRole("button", { name: "Save path as flow" }).click();
    const dialog = page.getByRole("dialog", { name: "Save path as flow" });
    await dialog.waitFor();
    await dialog.getByLabel("Start").selectOption("qa-app-shop");
    const help = sampleFlowGraph.nodes.find((n) => n.kind === "modal")!;
    await dialog.getByLabel("Target").selectOption(help.id);
    const steps = await dialog.locator(".rx-steps-preview li").allTextContents();
    check(steps.length >= 4 && steps.some((s) => s.includes("Open help")), `steps preview: ${steps.join(" / ")}`);
    await dialog.getByLabel("Name").fill("Shop to help");
    await page.screenshot({ path: path.join(OUT, "phase4-save-flow-dialog.png") });
    await dialog.getByRole("button", { name: "Save flow" }).click();
    await dialog.getByText("Saved “Shop to help”").waitFor();
    const flowBody = posts.find((p) => p.url === "flows")?.body;
    check(flowBody?.name === "Shop to help" && flowBody.host === "127.0.0.1" && flowBody.startUrl === APP_PAGES["qa-app-shop"].url && flowBody.steps.length === steps.length, "POST /api/flows sends { name, host, startUrl, steps }");
    await dialog.getByRole("button", { name: "Close" }).click();

    // ---- result tabs ----
    for (const [tab, text] of [
      ["Capture flows (state graph)", "Not carried out (3)"],
      ["Flow tests", "Flows (3)"],
      ["Negative paths", "Expired session"],
      ["Fuzzing", "Fields fuzzed"],
    ] as const) {
      await page.getByRole("tab", { name: tab, exact: true }).click();
      const visible = await page.locator("#run-tabpanel").getByText(text).first().isVisible();
      check(visible, `${tab} tab renders (${text})`);
    }
    await page.getByRole("tab", { name: "Capture flows (state graph)", exact: true }).click();
    await page.locator("#run-tabpanel").screenshot({ path: path.join(OUT, "phase4-flows-tab.png") });
  } catch (err) {
    problems.push(`script error: ${err instanceof Error ? err.message : String(err)}`);
    await page.screenshot({ path: path.join(OUT, "phase4-failure.png"), fullPage: true }).catch(() => {});
  } finally {
    await browser.close();
  }
  console.log(log.join("\n"));
  if (problems.length) {
    console.log(`\n${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
    process.exit(1);
  }
  console.log("\nPhase 4 frontend smoke check passed.");
}

main();

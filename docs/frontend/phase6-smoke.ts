// Phase 6 frontend smoke check (MVP): New run "Security (permission required)" preset → safety
// panel summary of what the intrusive actions send → second login session select → intrusive
// opt-in + typed hostname → POST /api/runs body; then the four security result tabs. The APIs
// are mocked with tests/fixtures/results.
//
//   SE_DATA_DIR=$(mktemp -d) npx next start -p 3202     # after npx next build
//   npx tsx docs/frontend/phase6-smoke.ts [baseUrl]
import fs from "fs";
import path from "path";
import { chromium, type BrowserContext, type Page } from "playwright";
import type { RunState } from "../../src/lib/runs/types";
import { APP_PAGES, SAMPLE_RUN_ID, headersResult, phase6Catalog, sampleAuthProfiles, sampleCatalog, sampleRun, sampleSettings, securityResults } from "../../tests/fixtures/results";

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

const profiles = [...sampleAuthProfiles, { ...sampleAuthProfiles[0], name: "qa-demo-b", createdAt: "2026-12-01T09:14:00.000Z" }];
const results: Record<string, unknown> = { headers: headersResult, ...securityResults };
const t = (min: number) => `2026-12-01T10:${String(min).padStart(2, "0")}:00.000Z`;
const run: RunState = {
  ...sampleRun,
  url: APP_PAGES["qa-app-dashboard"].url,
  settings: { ...sampleRun.settings, authProfile: "qa-demo" },
  safety: { ...sampleRun.safety, intrusiveAllowed: true, optIns: { formSubmissions: false, intrusive: true }, confirmedHost: "127.0.0.1" },
  actions: [
    ...sampleRun.actions.filter((a) => a.id === "discover" || a.id === "extract"),
    ...phase6Catalog.map((c, i) => ({
      id: c.id,
      label: c.label,
      kind: "site" as const,
      risk: c.risk as RunState["actions"][number]["risk"],
      autoIncluded: false,
      options: c.id === "idor" ? { ...c.defaultOptions, secondProfile: "qa-demo-b" } : c.defaultOptions,
      status: "succeeded" as const,
      startedAt: t(i),
      finishedAt: t(i + 1),
      summary: (results[c.id] as { summary: RunState["actions"][number]["summary"] }).summary,
    })),
  ],
};

async function mockApi(ctx: BrowserContext) {
  const posts: { url: string; body: any }[] = [];
  await ctx.route("**/api/actions", (r) => r.fulfill({ json: { actions: [...sampleCatalog.actions, ...phase6Catalog] } }));
  await ctx.route("**/api/settings", (r) => r.fulfill({ json: sampleSettings }));
  await ctx.route("**/api/auth-profiles", (r) => r.fulfill({ json: { profiles } }));
  await ctx.route("**/api/runs", (r) => {
    posts.push({ url: "runs", body: JSON.parse(r.request().postData() ?? "{}") });
    return r.fulfill({ json: { runId: SAMPLE_RUN_ID } });
  });
  const base = `**/api/runs/${SAMPLE_RUN_ID}`;
  await ctx.route(base, (r) => r.fulfill({ json: { run } }));
  await ctx.route(`${base}/events*`, (r) => r.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: "event: end\ndata: {}\n\n" }));
  await ctx.route(`${base}/graph*`, (r) => r.fulfill({ json: { nodes: [], edges: [] } }));
  await ctx.route(`${base}/files/**`, (r) => r.fulfill({ json: { runId: SAMPLE_RUN_ID, seedUrl: run.url, crawledAt: run.createdAt, pages: [] } }));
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
  watch(page, "phase6");
  try {
    // ---- New run: preset, safety summary, second session ----
    await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
    await page.getByLabel("URL").fill(APP_PAGES["qa-app-dashboard"].url);
    await page.getByLabel("Log in with").selectOption("qa-demo");
    await page.getByRole("button", { name: "Security (permission required)" }).click();
    for (const label of ["Headers & cookies", "Auth checks", "IDOR (cross-user access)", "Injection & XSS", "Rate limits"]) {
      check(await page.getByRole("checkbox", { name: label }).isChecked(), `Security preset selects ${label}`);
    }
    check((await page.locator(".action-card.planned", { hasText: "Rate limits" }).count()) === 0, "built security actions are not greyed out as planned");

    const plan = page.getByRole("list", { name: "What the intrusive actions will send" });
    const items = await plan.locator("li").allInnerTexts();
    check(items.length === 3, `safety panel lists the 3 intrusive actions (${items.length})`);
    check(items.some((i) => i.startsWith("Injection & XSS: harmless markers") && i.includes("POST forms only in full mode") && i.includes("max targets 30")), "injection line: markers, POST only in full mode, current options");
    check(items.some((i) => i.startsWith("Rate limits: up to 10 invalid login attempts per form")), "rate-limits line uses the attempts option (10)");
    check(items.some((i) => i.includes("GET requests only") && i.includes("Choose a second login session")), "IDOR line asks for a second session");

    // Changing attempts updates the summary.
    await page.locator('button[aria-controls="options-rate-limits"]').click();
    await page.locator("#options-rate-limits").getByLabel("Attempts").fill("25");
    check((await plan.innerText()).includes("up to 25 invalid login attempts"), "summary follows the edited attempts option (25)");

    // Second login session: excludes the Log in with profile.
    await page.locator('button[aria-controls="options-idor"]').click();
    const second = page.getByLabel("Second login session");
    const opts = await second.locator("option").allTextContents();
    check(!opts.some((o) => o.startsWith("qa-demo ·")) && opts.some((o) => o.startsWith("qa-demo-b")), `second session excludes “qa-demo”: ${opts.join(" | ")}`);
    await second.selectOption("qa-demo-b");
    const idorLine = (await plan.locator("li").allInnerTexts()).find((i) => i.startsWith("IDOR")) ?? "";
    check(idorLine.includes("“qa-demo” (user A)") && idorLine.includes("“qa-demo-b” (user B)") && !idorLine.includes("Choose"), `IDOR line names both sessions: ${idorLine}`);

    // Opt-in + hostname confirmation still gate the run (the server refuses without them).
    await page.getByText("I own this site or have permission to test it.").click();
    check(await page.getByLabel("Run intrusive tests against this site").isVisible(), "intrusive opt-in checkbox is still shown");
    check(await page.getByLabel(/Type the hostname to confirm/).isVisible(), "hostname confirmation is still shown");
    await page.getByLabel("Run intrusive tests against this site").check();
    await page.getByLabel(/Type the hostname to confirm/).fill("127.0.0.1");
    await page.locator(".panel.safety").screenshot({ path: path.join(OUT, "phase6-safety-panel.png") });
    await page.getByRole("button", { name: "Start run" }).click();
    await page.waitForURL(`**/runs/${SAMPLE_RUN_ID}`);
    const body = posts.find((p) => p.url === "runs")?.body;
    const idor = body?.actions?.find((a: any) => a.id === "idor");
    const rl = body?.actions?.find((a: any) => a.id === "rate-limits");
    check(idor?.options?.secondProfile === "qa-demo-b", `POST /api/runs sends idor.options.secondProfile = ${idor?.options?.secondProfile}`);
    check(rl?.options?.attempts === 25, `POST /api/runs sends rate-limits.options.attempts = ${rl?.options?.attempts}`);
    check(body?.optIns?.intrusive === true && body?.confirmHost === "127.0.0.1", "POST /api/runs sends the intrusive opt-in and the typed hostname");

    // ---- result tabs ----
    await page.goto(`${BASE}/runs/${SAMPLE_RUN_ID}`, { waitUntil: "networkidle" });
    const panel = page.locator("#run-tabpanel");
    for (const [tab, texts] of [
      ["Auth checks", ["/qa/app/reports", "exposed", "protected"]],
      ["IDOR (cross-user access)", ["/qa/app/orders/1001", "leaked", "isolated"]],
      ["Injection & XSS", ["reflected unescaped", "SQL error", "escaped"]],
      ["Rate limits", ["throttled from attempt 6", "not throttled", "#1–5 401 · #6–10 429"]],
    ] as const) {
      await page.getByRole("tab", { name: tab, exact: true }).click();
      for (const text of texts) {
        const visible = await panel.getByText(text, { exact: true }).first().isVisible().catch(() => false);
        check(visible, `${tab} tab shows “${text}”`);
      }
      if (tab === "Rate limits") await panel.screenshot({ path: path.join(OUT, "phase6-rate-limits-tab.png") });
    }
  } catch (err) {
    problems.push(`script error: ${err instanceof Error ? err.message : String(err)}`);
    await page.screenshot({ path: path.join(OUT, "phase6-failure.png"), fullPage: true }).catch(() => {});
  } finally {
    await browser.close();
  }
  console.log(log.join("\n"));
  if (problems.length) {
    console.log(`\n${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
    process.exit(1);
  }
  console.log("\nPhase 6 frontend smoke check passed.");
}

main();

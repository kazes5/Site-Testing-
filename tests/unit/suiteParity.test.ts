// The same GeneratedTest[] run (a) by the in-app interpreter and (b) compiled into a suite and
// run by plain Playwright must give the same verdict, step by step.
import fs from "fs";
import http from "http";
import path from "path";
import type { AddressInfo } from "net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "playwright";
import { prepareContext } from "@/lib/browserContext";
import { runPlaywright } from "@/lib/actions/builtin/run-suite";
import { GUARDED_CONTEXT_OPTIONS, RequestGuard } from "@/lib/safety/requestGuard";
import { compileSuite } from "@/lib/steps/compiler";
import { runTest } from "@/lib/steps/interpreter";
import type { GeneratedTest, Step, TestRecord } from "@/lib/steps/types";
import { recordsFromReport, PwReport } from "@/lib/suite/report";
import { useTempDataDir } from "./helpers";

const PAGES: Record<string, string> = {
  "/clean": `<title>Clean</title><h1>Hello world</h1><div id="hidden" hidden>secret</div><a href="/product/42">Product</a>
    <label for="topic">Topic</label><select id="topic"><option>Sales</option><option>Help</option></select>
    <label><input type="checkbox" id="agree"> Agree</label><input id="q" aria-label="Search">`,
  "/product/42": "<title>P</title><h1>Product 42</h1>",
  "/errors": `<title>E</title><h1>Errors</h1><img src="/nope.png"><script>console.error("bad thing"); setTimeout(() => { throw new Error("kaboom") }, 0)</script>`,
  "/native": `<form method="post" action="/submit"><label for="email">Email</label><input id="email" name="email" type="email" required><button type="submit">Send</button></form>`,
  "/novalidate": `<form method="post" action="/submit" novalidate><label for="name">Name</label><input id="name" name="name"><button type="submit">Send</button></form>`,
  "/hint": `<form><label for="b">B</label><input id="b" aria-describedby="b-hint"><span id="b-hint">Optional</span></form>`,
};

let server: http.Server;
let base = "";
const posts: string[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const p = (req.url ?? "/").split("?")[0];
    if (req.method === "POST") posts.push(p);
    req.resume();
    const body = PAGES[p];
    res.statusCode = body ? 200 : 404;
    res.setHeader("content-type", "text/html");
    res.end(`<!doctype html><html><body>${body ?? "<h1>missing</h1>"}</body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => server?.close());

function cases(): GeneratedTest[] {
  const t = (id: string, title: string, steps: Step[]): GeneratedTest => ({ id, actionId: "parity", title, pageId: id, pageUrl: `${base}/x`, tags: [], steps });
  return [
    t("clean", "Clean page, every kind of step", [
      { op: "goto", url: `${base}/clean` },
      { op: "expectStatus", max: 399 },
      { op: "expectVisible", locator: 'role=heading[name="Hello world"]' },
      { op: "expectText", locator: "h1", text: "Hello" },
      { op: "expectHidden", locator: "#hidden" },
      { op: "select", locator: "#topic", value: "Help" },
      { op: "check", locator: "#agree" },
      { op: "fill", locator: 'role=textbox[name="Search"]', value: "shoes" },
      { op: "press", locator: "#q", key: "Tab" },
      { op: "expectNoConsoleErrors" },
      { op: "expectNoFailedRequests" },
      { op: "click", locator: "text=Product" },
      { op: "expectUrl", template: "/product/:id" },
      { op: "back" },
      { op: "reload" },
      { op: "expectUrl", template: "/clean" },
    ]),
    t("errors-console", "Console errors fail", [{ op: "goto", url: `${base}/errors` }, { op: "expectStatus", max: 399 }, { op: "expectNoConsoleErrors" }, { op: "expectNoFailedRequests" }]),
    t("errors-requests", "Failed requests fail", [{ op: "goto", url: `${base}/errors` }, { op: "expectNoFailedRequests" }]),
    t("missing", "404 fails", [{ op: "goto", url: `${base}/missing` }, { op: "expectStatus", max: 399 }, { op: "expectNoConsoleErrors" }]),
    t("native", "Native validation blocks the submit", [
      { op: "goto", url: `${base}/native` },
      { op: "submit", locator: 'role=button[name="Send"]' },
      { op: "expectInvalid", locator: "#email" },
      { op: "expectNoNavigation" },
      { op: "expectNoRequest", method: "POST", urlPattern: "/submit" },
    ]),
    t("novalidate", "Missing validation: the guard blocks the POST but the attempt is seen", [
      { op: "goto", url: `${base}/novalidate` },
      { op: "submit", locator: 'role=button[name="Send"]' },
      { op: "expectNoRequest", method: "POST", urlPattern: "/submit" },
    ]),
    t("hint", "A plain hint is not an error", [{ op: "goto", url: `${base}/hint` }, { op: "expectInvalid", locator: "#b" }]),
    t("wrong-text", `Wrong text "quoted" \`tick\` \${x}`, [{ op: "goto", url: `${base}/clean` }, { op: "expectText", locator: "h1", text: "Goodbye" }]),
    t("visual", "Visual baseline matches", [{ op: "goto", url: `${base}/clean` }, { op: "screenshot", name: "clean-page" }]),
  ];
}

describe("interpreter ↔ exported suite parity", () => {
  it("gives the same verdict for every test and step, in read-only mode", async () => {
    const root = useTempDataDir();
    const runDir = path.join(root, "runs", "run-parity");
    fs.mkdirSync(runDir, { recursive: true });
    const tests = cases();

    // (a) in-app
    const browser = await chromium.launch();
    const inApp: TestRecord[] = [];
    const baseline = path.join(runDir, "baseline.png");
    try {
      for (const test of tests) {
        const context = await prepareContext(await browser.newContext({ ...GUARDED_CONTEXT_OPTIONS, viewport: { width: 1280, height: 900 } }));
        const guard = new RequestGuard({ mode: "read-only", origins: [base] });
        await guard.install(context);
        const page = await context.newPage();
        inApp.push(await runTest(page, test, { runDir, requestGuard: guard }));
        if (test.id === "visual") await page.screenshot({ path: baseline, fullPage: true });
        await context.close();
      }
    } finally {
      await browser.close();
    }

    // (b) compiled + plain Playwright
    posts.length = 0;
    await compileSuite(tests, {
      suiteDir: path.join(runDir, "suite"),
      guard: { mode: "read-only", origins: [base] },
      source: { runId: "run-parity", url: base },
      baselines: { "clean-page": baseline },
    });
    const reportPath = path.join(runDir, "suite-results", "report.json");
    const run = await runPlaywright(
      path.join(runDir, "suite", "playwright.config.ts"),
      { SE_RESULTS_FILE: reportPath, SE_OUTPUT_DIR: path.join(runDir, "suite-results", "artifacts") },
      { timeoutMs: 180_000 }
    );
    expect(fs.existsSync(reportPath), run.output).toBe(true);
    const report: PwReport = JSON.parse(fs.readFileSync(reportPath, "utf-8"));
    expect(report.errors ?? []).toEqual([]);
    const manifest = JSON.parse(fs.readFileSync(path.join(runDir, "suite", "manifest.json"), "utf-8"));
    const compiled = recordsFromReport(report, manifest, runDir);

    const verdicts = (rs: TestRecord[]) => rs.map((r) => [r.id, r.status, r.steps.map((s) => `${s.status}: ${s.title}`)]);
    expect(verdicts(compiled)).toEqual(verdicts(inApp));
    expect(Object.fromEntries(compiled.map((r) => [r.id, r.status]))).toEqual({
      clean: "passed",
      "errors-console": "failed",
      "errors-requests": "failed",
      missing: "failed",
      native: "passed",
      novalidate: "failed",
      hint: "failed",
      "wrong-text": "failed",
      visual: "passed",
    });
    // Same failure messages (both come from the shared runtime).
    for (const id of ["errors-console", "errors-requests", "missing", "novalidate"]) {
      const a = inApp.find((r) => r.id === id)!.error!.replace(/\d+\.\d+\.\d+\.\d+:\d+/g, "host");
      const b = compiled.find((r) => r.id === id)!.error!.replace(/\d+\.\d+\.\d+\.\d+:\d+/g, "host");
      expect(b, id).toContain(a.split("\n")[0]);
    }
    expect(compiled.find((r) => r.id === "missing")!.screenshot).toMatch(/^suite-results\/artifacts\/.+\.png$/);
    expect(posts).toEqual([]); // the suite's read-only guard aborted the novalidate POST
  }, 240_000);
});

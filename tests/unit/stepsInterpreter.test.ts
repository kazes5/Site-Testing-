import fs from "fs";
import http from "http";
import path from "path";
import type { AddressInfo } from "net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Browser, chromium, Page } from "playwright";
import { prepareContext } from "@/lib/browserContext";
import { GUARDED_CONTEXT_OPTIONS, RequestGuard } from "@/lib/safety/requestGuard";
import { runTest } from "@/lib/steps/interpreter";
import type { GeneratedTest, Step } from "@/lib/steps/types";
import { useTempDataDir } from "./helpers";

const PAGES: Record<string, string> = {
  "/clean": `<title>Clean</title><h1>Hello world</h1><div id="hidden" hidden>secret</div><a href="/product/42">Product</a>
    <label for="topic">Topic</label><select id="topic"><option>Sales</option><option>Help</option></select>
    <label><input type="checkbox" id="agree"> Agree</label><input id="q" aria-label="Search">`,
  "/product/42": "<title>P</title><h1>Product 42</h1>",
  "/errors": `<title>E</title><img src="/nope.png"><script>console.error("bad thing")</script>`,
  "/native": `<form method="post" action="/submit"><label for="email">Email</label><input id="email" name="email" type="email" required><button type="submit">Send</button></form>`,
  "/novalidate": `<form method="post" action="/submit" novalidate><label for="name">Name</label><input id="name" name="name"><button type="submit">Send</button></form>`,
  "/alert": `<form><label for="a">A</label><input id="a"><span role="alert">A is wrong</span></form>`,
  "/hint": `<form><label for="b">B</label><input id="b" aria-describedby="b-hint"><span id="b-hint">Optional</span><span role="alert" hidden>B is wrong</span></form>`,
};

let server: http.Server;
let base = "";
const posts: string[] = [];
let browser: Browser;
let runDir = "";

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const p = (req.url ?? "/").split("?")[0];
    if (req.method === "POST") {
      posts.push(p);
      req.resume();
      res.setHeader("content-type", "text/html");
      res.end("<title>Thanks</title><h1>Thanks</h1>");
      return;
    }
    const body = PAGES[p];
    res.statusCode = body ? 200 : 404;
    res.setHeader("content-type", "text/html");
    res.end(`<!doctype html><html><body>${body ?? "missing"}</body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
  runDir = path.join(useTempDataDir(), "runs", "run-interp");
  fs.mkdirSync(runDir, { recursive: true });
});

afterAll(async () => {
  await browser?.close();
  server?.close();
});

const t = (id: string, steps: Step[]): GeneratedTest => ({ id, actionId: "test", title: id, tags: [], steps });

async function withPage<T>(fn: (page: Page, guard: RequestGuard | undefined) => Promise<T>, mode?: "read-only" | "full"): Promise<T> {
  const context = await prepareContext(await browser.newContext({ ...GUARDED_CONTEXT_OPTIONS, viewport: { width: 1280, height: 900 } }));
  const guard = mode ? new RequestGuard({ mode, origins: [base] }) : undefined;
  if (guard) await guard.install(context);
  try {
    return await fn(await context.newPage(), guard);
  } finally {
    await context.close();
  }
}

describe("step interpreter", () => {
  it("runs navigation, interaction and expectation steps with readable titles", async () => {
    const rec = await withPage((page) =>
      runTest(
        page,
        t("happy", [
          { op: "goto", url: `${base}/clean` },
          { op: "expectStatus", max: 399 },
          { op: "expectVisible", locator: "role=heading[name=\"Hello world\"]" },
          { op: "expectText", locator: "h1", text: "Hello" },
          { op: "expectHidden", locator: "#hidden" },
          { op: "select", locator: "#topic", value: "Help" },
          { op: "check", locator: "#agree" },
          { op: "fill", locator: "role=textbox[name=\"Search\"]", value: "shoes" },
          { op: "press", locator: "#q", key: "Tab" },
          { op: "expectNoConsoleErrors" },
          { op: "expectNoFailedRequests" },
          { op: "click", locator: "text=Product" },
          { op: "expectUrl", template: "/product/:id" },
          { op: "back" },
          { op: "expectUrl", template: `${base}/clean` },
          { op: "reload" },
          { op: "clearCookies" },
          { op: "waitForLoad" },
        ]),
        { runDir }
      )
    );
    expect(rec.error).toBeUndefined();
    expect(rec.status).toBe("passed");
    expect(rec.steps.every((s) => s.status === "passed")).toBe(true);
    expect(rec.steps.map((s) => s.title).slice(0, 8)).toEqual([
      "Open /clean",
      "Page responds with HTTP status ≤ 399",
      'heading "Hello world" is visible',
      'h1 contains "Hello"',
      "#hidden is hidden",
      'Select "Help" in #topic',
      "Check #agree",
      'Fill textbox "Search" with "shoes"',
    ]);
  });

  it("fails on the first failing step, screenshots it and skips the rest", async () => {
    const rec = await withPage((page) =>
      runTest(
        page,
        t("broken/page", [
          { op: "goto", url: `${base}/errors` },
          { op: "expectStatus", max: 399 },
          { op: "expectNoConsoleErrors" },
          { op: "expectNoFailedRequests" },
        ]),
        { runDir }
      )
    );
    expect(rec.status).toBe("failed");
    expect(rec.steps.map((s) => s.status)).toEqual(["passed", "passed", "failed", "skipped"]);
    expect(rec.error).toMatch(/console error\(s\): .*bad thing/);
    expect(rec.screenshot).toBe("test-screenshots/broken_page.png");
    expect(fs.existsSync(path.join(runDir, rec.screenshot!))).toBe(true);

    const failed = await withPage((page) =>
      runTest(page, t("404s", [{ op: "goto", url: `${base}/errors` }, { op: "expectNoFailedRequests" }]))
    );
    expect(failed.error).toMatch(/1 failed request\(s\): "404 image .*\/nope\.png"/);
    const status = await withPage((page) => runTest(page, t("status", [{ op: "goto", url: `${base}/missing` }, { op: "expectStatus", max: 399 }])));
    expect(status.error).toBe("Main document returned HTTP 404 (expected ≤ 399)");
  });

  it("expectInvalid: native validity, visible role=alert, and not a hidden alert or a plain hint", async () => {
    const native = await withPage(
      (page) =>
        runTest(
          page,
          t("native", [
            { op: "goto", url: `${base}/native` },
            { op: "submit", locator: "role=button[name=\"Send\"]" },
            { op: "expectInvalid", locator: "#email" },
            { op: "expectNoNavigation" },
            { op: "expectNoRequest", method: "POST", urlPattern: "/submit" },
          ])
        ),
      "read-only"
    );
    expect(native.status).toBe("passed");
    const alert = await withPage((page) => runTest(page, t("alert", [{ op: "goto", url: `${base}/alert` }, { op: "expectInvalid", locator: "#a" }])));
    expect(alert.status).toBe("passed");
    const hint = await withPage((page) => runTest(page, t("hint", [{ op: "goto", url: `${base}/hint` }, { op: "expectInvalid", locator: "#b" }])));
    expect(hint.status).toBe("failed");
    expect(hint.error).toMatch(/#b shows no validation error/);
  });

  it("read-only guard: a submit that the browser sends is blocked, and expectNoRequest still sees the attempt", async () => {
    posts.length = 0;
    const rec = await withPage(
      async (page, guard) => {
        const r = await runTest(
          page,
          t("nv", [
            { op: "goto", url: `${base}/novalidate` },
            { op: "submit", locator: "role=button[name=\"Send\"]" },
            { op: "expectNoRequest", method: "POST", urlPattern: "/submit" },
          ]),
          { requestGuard: guard }
        );
        expect(guard!.blocked.map((b) => b.method)).toEqual(["POST"]);
        return r;
      },
      "read-only"
    );
    expect(rec.status).toBe("failed");
    expect(rec.error).toMatch(/A POST request was sent to .*\/submit/);
    expect(posts).toEqual([]);
  });

  it("full mode: submit runs inside allowSubmissions so the same-origin POST goes through", async () => {
    posts.length = 0;
    const rec = await withPage(
      (page, guard) =>
        runTest(
          page,
          t("full", [
            { op: "goto", url: `${base}/novalidate` },
            { op: "fill", locator: "#name", value: "Ann" },
            { op: "submit", locator: "role=button[name=\"Send\"]" },
            { op: "expectUrl", template: "/submit" },
            { op: "expectText", locator: "h1", text: "Thanks" },
          ]),
          { requestGuard: guard }
        ),
      "full"
    );
    expect(rec.status, rec.error).toBe("passed");
    expect(posts).toEqual(["/submit"]);
  });

  it("stops when the signal is aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const rec = await withPage((page) =>
      runTest(page, t("abort", [{ op: "goto", url: `${base}/clean` }, { op: "expectStatus", max: 399 }]), { signal: controller.signal })
    );
    expect(rec.status).toBe("skipped");
    expect(rec.steps.map((s) => s.status)).toEqual(["skipped", "skipped"]);
    expect(rec.error).toBe("Cancelled");
  });

  it("the screenshot step saves a file under the run folder", async () => {
    const rec = await withPage((page) => runTest(page, t("shot", [{ op: "goto", url: `${base}/clean` }, { op: "screenshot", name: "clean" }]), { runDir }));
    expect(rec.status).toBe("passed");
    expect(fs.existsSync(path.join(runDir, "test-screenshots", "shot-clean.png"))).toBe(true);
  });
});

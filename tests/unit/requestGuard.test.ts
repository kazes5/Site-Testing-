import http from "http";
import type { AddressInfo } from "net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, Browser } from "playwright";
import { GUARDED_CONTEXT_OPTIONS, RequestGuard } from "@/lib/safety/requestGuard";

// Two local servers = two origins. The page on `site` fires fetches at itself and at `other`.
let site: http.Server;
let other: http.Server;
let siteUrl = "";
let otherUrl = "";
const received: string[] = [];
let browser: Browser;

function listen(server: http.Server): Promise<string> {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
}

beforeAll(async () => {
  site = http.createServer((req, res) => {
    received.push(`site ${req.method} ${req.url}`);
    if (req.url === "/") {
      res.setHeader("content-type", "text/html");
      res.end("<html><body>ok</body></html>");
    } else {
      res.setHeader("access-control-allow-origin", "*");
      res.end("done");
    }
  });
  other = http.createServer((req, res) => {
    received.push(`other ${req.method} ${req.url}`);
    res.setHeader("access-control-allow-origin", "*");
    res.end("done");
  });
  siteUrl = await listen(site);
  otherUrl = await listen(other);
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  site?.close();
  other?.close();
});

async function fire(guard: RequestGuard, method: string, url: string, inSubmission = false): Promise<boolean> {
  const context = await browser.newContext(GUARDED_CONTEXT_OPTIONS);
  await guard.install(context);
  const page = await context.newPage();
  await page.goto(siteUrl);
  const call = () => page.evaluate(async ([m, u]) => fetch(u, { method: m }).then(() => true, () => false), [method, url]);
  const ok = inSubmission ? await guard.allowSubmissions(call) : await call();
  await context.close();
  return ok;
}

describe("request guard (real browser)", () => {
  it("read-only mode lets GETs through and aborts every mutating request", async () => {
    const guard = new RequestGuard({ mode: "read-only", origins: [siteUrl] });
    received.length = 0;
    expect(await fire(guard, "GET", `${siteUrl}/data`)).toBe(true);
    expect(await fire(guard, "POST", `${siteUrl}/save`, true)).toBe(false);
    expect(received).toContain("site GET /data");
    expect(received).not.toContain("site POST /save");
    expect(guard.blocked[0]).toMatchObject({ method: "POST", reason: "read-only mode (production host)" });
    expect(guard.mutatingRequestsSent).toBe(0);
  });

  it("full mode allows same-origin mutations only inside an approved submission", async () => {
    const guard = new RequestGuard({ mode: "full", origins: [siteUrl] });
    received.length = 0;
    expect(await fire(guard, "POST", `${siteUrl}/stray`)).toBe(false);
    expect(await fire(guard, "POST", `${siteUrl}/submit`, true)).toBe(true);
    expect(received).not.toContain("site POST /stray");
    expect(received).toContain("site POST /submit");
    expect(guard.mutatingRequestsSent).toBe(1);
  });

  it("always aborts off-origin mutating requests", async () => {
    const guard = new RequestGuard({ mode: "full", origins: [siteUrl] });
    received.length = 0;
    expect(await fire(guard, "POST", `${otherUrl}/pay`, true)).toBe(false);
    expect(received.some((r) => r.startsWith("other POST"))).toBe(false);
    expect(guard.blocked[0].reason).toBe("off-origin mutating request");
  });
});

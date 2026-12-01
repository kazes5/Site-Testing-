// Verifies the fixture site's /qa/ ground truth at the HTTP level (no app code involved), so
// a failing acceptance test can be blamed on the action under test, never on the fixture.
// Passes before the Phase 2 features are merged.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "playwright";
import { startFixtureSite, FixtureSite } from "../fixtures/site";

let site: FixtureSite;
let base = "";

beforeAll(async () => {
  site = await startFixtureSite();
  base = site.url.replace(/\/$/, "");
});
afterAll(() => site?.close());

const get = (p: string, init: RequestInit = {}) => fetch(`${base}${p}`, { redirect: "manual", ...init });
const SECURITY_HEADERS = ["content-security-policy", "x-frame-options", "x-content-type-options", "referrer-policy"];
const QA_PAGES = ["/qa/", "/qa/broken-links", "/qa/console", "/qa/signup", "/qa/signup-js", "/qa/signup-novalidate", "/qa/account", "/qa/target", "/qa/logout"];

describe("fixture /qa/ ground truth (HTTP level)", () => {
  it("serves the QA pages with 200", async () => {
    for (const p of [...QA_PAGES, "/qa/secure-headers"]) {
      const res = await get(p);
      expect(res.status, p).toBe(200);
      expect(res.headers.get("content-type"), p).toMatch(/text\/html/);
    }
  });

  it("broken links: /qa/missing 404, /qa/server-error 500, /qa/api/fail 500, /qa/missing.png 404", async () => {
    expect((await get("/qa/missing")).status).toBe(404);
    expect((await get("/qa/server-error")).status).toBe(500);
    expect((await get("/qa/api/fail")).status).toBe(500);
    expect((await get("/qa/missing.png")).status).toBe(404);
  });

  it("redirect chain: /qa/old 301 → /qa/older 302 → /qa/target 200 (2 hops)", async () => {
    const a = await get("/qa/old");
    expect(a.status).toBe(301);
    expect(a.headers.get("location")).toBe("/qa/older");
    const b = await get("/qa/older");
    expect(b.status).toBe(302);
    expect(b.headers.get("location")).toBe("/qa/target");
    const followed = await fetch(`${base}/qa/old`);
    expect(followed.status).toBe(200);
    expect(new URL(followed.url).pathname).toBe("/qa/target");
  });

  it("the external dead link refuses connections", async () => {
    await expect(fetch("http://127.0.0.1:1/dead")).rejects.toThrow();
  });

  it("links page lists internal, external, mailto and fragment links", async () => {
    const html = await (await get("/qa/broken-links")).text();
    for (const href of ["/qa/missing", "/qa/old", "/qa/target", "/qa/server-error", "http://127.0.0.1:1/dead", "mailto:qa@example.com", "#top"]) {
      expect(html).toContain(`href="${href}"`);
    }
  });

  it("every QA page lacks CSP, frame protection, nosniff and referrer-policy; /qa/secure-headers has them all", async () => {
    for (const p of [...QA_PAGES, "/qa/missing", "/qa/server-error"]) {
      const res = await get(p);
      for (const h of SECURITY_HEADERS) expect(res.headers.get(h), `${p} ${h}`).toBeNull();
    }
    const secure = await get("/qa/secure-headers");
    expect(secure.headers.get("content-security-policy")).toBe("default-src 'self'");
    expect(secure.headers.get("x-frame-options")).toBe("DENY");
    expect(secure.headers.get("x-content-type-options")).toBe("nosniff");
    expect(secure.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(secure.headers.get("strict-transport-security")).toBeTruthy();
    expect(site.url.startsWith("http://")).toBe(true); // → headers:no-https
  });

  it("/qa/ sets the insecure cookie sid and the good cookie prefs; no other page sets cookies", async () => {
    const res = await get("/qa/");
    const cookies = res.headers.getSetCookie();
    expect(cookies).toEqual(["sid=abc123; Path=/", "prefs=1; Path=/; HttpOnly; SameSite=Lax"]);
    for (const p of QA_PAGES.filter((x) => x !== "/qa/")) expect((await get(p)).headers.getSetCookie(), p).toEqual([]);
  });

  it("forms: native validation, JS validation, no validation, and the dangerous account form", async () => {
    const signup = await (await get("/qa/signup")).text();
    expect(signup).toMatch(/<form id="signup" method="post" action="\/qa\/signup">/);
    expect(signup).toMatch(/name="email" type="email" required/);
    expect(signup).toMatch(/type="password" required minlength="8"/);
    expect(signup).toMatch(/type="number" min="18" max="120"/);
    expect(signup).toMatch(/pattern="\[0-9\]\{5\}"/);
    expect(signup).toMatch(/maxlength="12"/);
    expect(await (await get("/qa/signup-js")).text()).toMatch(/novalidate[\s\S]*aria-invalid[\s\S]*role="alert"|role="alert"[\s\S]*aria-invalid/);
    const nv = await (await get("/qa/signup-novalidate")).text();
    expect(nv).toMatch(/action="\/qa\/signup-novalidate" novalidate/);
    expect(nv).not.toMatch(/<script/);
    const account = await (await get("/qa/account")).text();
    expect(account).toContain('action="/qa/account/delete"');
    expect(account).toContain(">Delete account</button>");
    expect(account).toContain('href="/qa/logout">Sign out</a>');
  });

  it("records every request, non-GET requests as mutations and dangerous hits", async () => {
    const before = { r: site.requests.length, m: site.mutations.length, d: site.dangerousHits.length };
    await get("/qa/signup", { method: "POST", body: "email=a%40example.com" });
    await get("/qa/account/delete", { method: "POST" });
    await get("/qa/logout");
    await get("/qa/", { method: "HEAD" });
    expect(site.requests.slice(before.r)).toEqual(["POST /qa/signup", "POST /qa/account/delete", "GET /qa/logout", "HEAD /qa/"]);
    expect(site.mutations.slice(before.m)).toEqual(["POST /qa/signup", "POST /qa/account/delete"]);
    expect(site.dangerousHits.slice(before.d)).toEqual(["POST /qa/account/delete", "GET /qa/logout"]);
  });

  it("in a browser: /qa/console logs the console error, the uncaught error, the 404 image and the 500 fetch", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      const bad: string[] = [];
      page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
      page.on("pageerror", (e) => pageErrors.push(e.message));
      page.on("response", (r) => r.status() >= 400 && bad.push(`${r.status()} ${new URL(r.url()).pathname}`));
      await page.goto(`${base}/qa/console`);
      await page.waitForTimeout(800);
      expect(consoleErrors).toContain("boom");
      expect(pageErrors).toContain("uncaught kaboom");
      expect(bad.sort()).toEqual(["404 /qa/missing.png", "500 /qa/api/fail"]);
    } finally {
      await browser.close();
    }
  });

  it("in a browser: /qa/signup blocks an empty submit natively; /qa/signup-novalidate submits a POST", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const posts: string[] = [];
      page.on("request", (r) => r.method() !== "GET" && posts.push(`${r.method()} ${new URL(r.url()).pathname}`));
      await page.goto(`${base}/qa/signup`);
      await page.click("role=button[name=\"Create account\"]");
      await page.waitForTimeout(300);
      expect(await page.locator("#su-email").evaluate((el: HTMLInputElement) => el.validity.valid)).toBe(false);
      await page.goto(`${base}/qa/signup-js`);
      await page.click("role=button[name=\"Join\"]");
      await expect.poll(() => page.locator("#js-email").getAttribute("aria-invalid")).toBe("true");
      expect(await page.locator("#js-email-error").textContent()).toBe("Email is required");
      expect(posts).toEqual([]);
      // Abort it so the test itself does not count as a mutation the app sent.
      await page.route("**/qa/signup-novalidate", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
      await page.goto(`${base}/qa/signup-novalidate`);
      await page.click("role=button[name=\"Register\"]");
      await page.waitForTimeout(300);
      expect(posts).toEqual(["POST /qa/signup-novalidate"]);
    } finally {
      await browser.close();
    }
  });
});

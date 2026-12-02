import fs from "fs";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRegistry } from "@/lib/runs";
import { RunManager } from "@/lib/runs/runManager";
import { readRunState } from "@/lib/runs/runStore";
import type { HeadersData } from "@/lib/actions/results";
import type { Finding } from "@/lib/actions/types";
import { CHECKED_HEADERS, cspWeaknesses, evaluatePage, gradeHeaders, parseCsp, parseSetCookie } from "@/lib/checks/headers";
import { startFixtureSite, FixtureSite } from "../fixtures/site";
import { useTempDataDir } from "./helpers";

interface Result {
  data: HeadersData;
  findings: Finding[];
  summary: { metrics: { label: string; value: unknown }[] };
}

describe("headers on the fixture /qa/ section", () => {
  let site: FixtureSite;
  let runId = "";
  let result: Result;
  const rule = (id: string) => result.findings.filter((f) => f.ruleId === id);
  const page = (p: string) => result.data.pages.find((x) => new URL(x.url).pathname === p)!;

  beforeAll(async () => {
    site = await startFixtureSite();
    useTempDataDir();
    const manager = new RunManager({ registry: createRegistry() });
    const state = manager.createRun({
      url: `${site.url}qa/`,
      actions: [{ id: "discover", options: { useSitemap: false } }, { id: "headers" }],
      settings: { maxPages: 30, maxDepth: 2 },
      attestation: true,
    });
    runId = state.runId;
    await manager.idle();
    result = JSON.parse(fs.readFileSync(path.join(process.env.SE_DATA_DIR!, "runs", runId, "actions", "headers", "result.json"), "utf-8"));
  }, 120_000);
  afterAll(() => site?.close());

  it("runs as a page collector on discover", () => {
    expect(readRunState(runId)!.actions.map((a) => [a.id, a.status])).toEqual([
      ["discover", "succeeded"],
      ["headers", "succeeded"],
    ]);
    expect(result.data.pages.length).toBeGreaterThanOrEqual(8);
  });

  it("captures the main-document headers of each page", () => {
    expect(page("/qa/secure-headers").headers).toEqual({
      "content-security-policy": "default-src 'self'",
      "strict-transport-security": "max-age=31536000",
      "x-frame-options": "DENY",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "permissions-policy": "camera=()",
    });
    expect(page("/qa/signup").headers["content-security-policy"]).toBeNull();
    expect(page("/qa/signup").https).toBe(false);
    // the redirected link is recorded with the final document's headers
    expect(result.data.pages.find((p) => p.pageId === "qa-old")?.url).toMatch(/\/qa\/target$/);
  });

  it("records cookie flags but never cookie values", () => {
    expect(page("/qa").cookies).toEqual([
      { name: "sid", secure: false, httpOnly: false, sameSite: null },
      { name: "prefs", secure: false, httpOnly: true, sameSite: "Lax" },
    ]);
    expect(JSON.stringify(result)).not.toContain("abc123");
  });

  it("groups each rule across pages", () => {
    const total = result.data.pages.length;
    expect(rule("headers:no-https")).toEqual([expect.objectContaining({ severity: "serious", occurrences: total })]);
    expect(rule("headers:missing-csp")).toEqual([expect.objectContaining({ severity: "moderate", occurrences: total - 1 })]);
    expect(rule("headers:missing-frame-protection")).toEqual([expect.objectContaining({ severity: "moderate", occurrences: total - 1 })]);
    expect(rule("headers:missing-nosniff")).toEqual([expect.objectContaining({ severity: "minor", occurrences: total - 1 })]);
    expect(rule("headers:missing-referrer-policy")).toEqual([expect.objectContaining({ severity: "minor", occurrences: total - 1 })]);
    expect(rule("headers:missing-hsts")).toEqual([]); // http only
    expect(rule("headers:weak-csp")).toEqual([]);
    for (const f of result.findings) {
      expect(f.recommendation.length).toBeGreaterThan(10);
      if (!f.ruleId.startsWith("headers:cookie") && f.ruleId !== "headers:no-https") {
        expect(f.evidence?.snippet).not.toContain("/qa/secure-headers");
      }
    }
  });

  it("flags the insecure session cookie (serious) but not the good one", () => {
    expect(rule("headers:cookie-no-httponly")).toEqual([
      expect.objectContaining({ severity: "serious", locator: "cookie:sid", occurrences: 1, url: expect.stringMatching(/\/qa$/) }),
    ]);
    expect(rule("headers:cookie-no-samesite")).toEqual([expect.objectContaining({ severity: "minor", locator: "cookie:sid" })]);
    expect(rule("headers:cookie-no-secure")).toEqual([]); // only flagged on https pages
    expect(result.findings.some((f) => f.locator === "cookie:prefs")).toBe(false);
  });

  it("grades every checked header per page (HSTS n/a on http)", () => {
    expect(page("/qa/secure-headers").grades).toEqual({
      "content-security-policy": "ok",
      "strict-transport-security": "n/a",
      "x-frame-options": "ok",
      "x-content-type-options": "ok",
      "referrer-policy": "ok",
      "permissions-policy": "ok",
    });
    expect(page("/qa/signup").grades).toEqual({
      "content-security-policy": "missing",
      "strict-transport-security": "n/a",
      "x-frame-options": "missing",
      "x-content-type-options": "missing",
      "referrer-policy": "missing",
      "permissions-policy": "missing",
    });
    for (const p of result.data.pages) {
      expect(Object.keys(p.grades ?? {}).sort()).toEqual([...CHECKED_HEADERS].sort());
      // a page with no findings has no missing/weak grade other than Permissions-Policy (no rule for it)
      if (evaluatePage(p).length === 0) {
        expect(Object.entries(p.grades!).filter(([h, g]) => h !== "permissions-policy" && (g === "missing" || g === "weak"))).toEqual([]);
      }
    }
  });

  it("summarises the matrix", () => {
    const m = Object.fromEntries(result.summary.metrics.map((x) => [x.label, x.value]));
    expect(m["HTTPS"]).toBe(`0/${result.data.pages.length}`);
    expect(m["With CSP"]).toBe(`1/${result.data.pages.length}`);
    expect(m["Cookies with weak flags"]).toBe("1/2");
  });
});

describe("header analysis helpers", () => {
  it("parses CSP and spots weak script policies", () => {
    expect(parseCsp("default-src 'self'; script-src 'self' cdn.test; frame-ancestors 'none'")).toEqual({
      "default-src": ["'self'"],
      "script-src": ["'self'", "cdn.test"],
      "frame-ancestors": ["'none'"],
    });
    expect(cspWeaknesses("default-src 'self'")).toEqual([]);
    expect(cspWeaknesses("default-src *")).toEqual(["default-src allows any origin (*)"]);
    expect(cspWeaknesses("script-src 'self' 'unsafe-inline'")).toEqual(["script-src allows 'unsafe-inline'"]);
    expect(cspWeaknesses("script-src 'unsafe-inline' 'nonce-abc'")).toEqual([]); // ignored by browsers when a nonce is present
  });

  it("parses Set-Cookie flags without the value", () => {
    expect(parseSetCookie("session_id=s3cr3t; Path=/; Secure; HttpOnly; SameSite=Strict")).toEqual({ name: "session_id", secure: true, httpOnly: true, sameSite: "Strict" });
    expect(JSON.stringify(parseSetCookie("a=s3cr3t"))).not.toContain("s3cr3t");
  });

  it("applies https-only rules and cookie severities", () => {
    const base = {
      pageId: "p",
      url: "https://x.test/",
      https: true,
      headers: { "content-security-policy": "default-src 'self'; script-src 'unsafe-inline'; frame-ancestors 'self'", "strict-transport-security": null, "x-frame-options": null, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "permissions-policy": null },
      cookies: [
        { name: "theme", secure: false, httpOnly: false, sameSite: "Lax" },
        { name: "auth_token", secure: true, httpOnly: false, sameSite: "Lax" },
      ],
    };
    expect(evaluatePage(base).map((v) => `${v.ruleId}:${v.severity}${v.cookie ? `:${v.cookie}` : ""}`).sort()).toEqual(
      [
        "headers:missing-hsts:moderate",
        "headers:weak-csp:minor",
        "headers:cookie-no-httponly:minor:theme",
        "headers:cookie-no-secure:moderate:theme",
        "headers:cookie-no-httponly:serious:auth_token",
      ].sort()
    );
  });

  it("grades headers: ok, missing, weak and n/a", () => {
    const none = { "content-security-policy": null, "strict-transport-security": null, "x-frame-options": null, "x-content-type-options": null, "referrer-policy": null, "permissions-policy": null };
    expect(gradeHeaders({ https: true, headers: none })).toEqual({
      "content-security-policy": "missing",
      "strict-transport-security": "missing",
      "x-frame-options": "missing",
      "x-content-type-options": "missing",
      "referrer-policy": "missing",
      "permissions-policy": "missing",
    });
    expect(
      gradeHeaders({
        https: true,
        headers: {
          "content-security-policy": "default-src 'self'; script-src 'unsafe-inline'",
          "strict-transport-security": "max-age=3600",
          "x-frame-options": "ALLOW-FROM https://x.test",
          "x-content-type-options": "sniff",
          "referrer-policy": "unsafe-url",
          "permissions-policy": "camera=()",
        },
      })
    ).toEqual({
      "content-security-policy": "weak",
      "strict-transport-security": "weak",
      "x-frame-options": "weak",
      "x-content-type-options": "weak",
      "referrer-policy": "weak",
      "permissions-policy": "ok",
    });
    // frame-ancestors covers framing; a long HSTS is ok; blank values count as missing
    const g = gradeHeaders({ https: true, headers: { ...none, "content-security-policy": "default-src 'self'; frame-ancestors 'none'", "strict-transport-security": "max-age=31536000; includeSubDomains", "referrer-policy": "  " } });
    expect(g).toMatchObject({ "content-security-policy": "ok", "x-frame-options": "ok", "strict-transport-security": "ok", "referrer-policy": "missing" });
    expect(gradeHeaders({ https: false, headers: { ...none, "strict-transport-security": "max-age=31536000" } })["strict-transport-security"]).toBe("n/a");
  });
});

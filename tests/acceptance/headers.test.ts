// Acceptance: headers & cookies (page collector on discover) against the /qa/ ground truth.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { HeadersData } from "@/lib/actions/results";
import type { Finding } from "@/lib/actions/types";
import { actionStatuses, filesContaining, findingIsOn, findingsByRule, QaEnv, QaRun, ResultFile, runQa, samePath, startQaEnv } from "./helpers";

let env: QaEnv;
let run: QaRun;
let headers: ResultFile<HeadersData>;

beforeAll(async () => {
  env = await startQaEnv();
  run = await runQa(env, ["headers"]);
  headers = run.result<HeadersData>("headers");
});
afterAll(() => env?.close());

const MISSING_RULES: { header: string; rule: RegExp }[] = [
  { header: "content-security-policy", rule: /csp|content-security/i },
  { header: "x-frame-options", rule: /frame/i },
  { header: "x-content-type-options", rule: /nosniff|content-type-options/i },
  { header: "referrer-policy", rule: /referrer/i },
];
const isSecurePage = (url: string) => samePath(url, "/qa/secure-headers");
const mentionsCookie = (f: Finding, name: string) =>
  new RegExp(`\\b${name}\\b`).test([f.title, f.description, f.locator ?? "", JSON.stringify(f.evidence ?? {})].join(" "));

describe("headers", () => {
  it("runs as a page collector on discover and succeeds", () => {
    expect(actionStatuses(run.state)).toMatchObject({ discover: "succeeded", headers: "succeeded" });
    expect(env.registry.get("headers")).toMatchObject({ kind: "page-collector", risk: "passive", dependsOn: ["discover"] });
    expect(headers.data.pages.map((p) => p.pageId).sort()).toEqual(run.sitemap().pages.map((p) => p.id).sort());
  });

  it("header data: every page except /qa/secure-headers lacks CSP, frame protection, nosniff and referrer-policy", () => {
    const secure = headers.data.pages.find((p) => isSecurePage(p.url));
    expect(secure).toBeTruthy();
    for (const { header } of MISSING_RULES) expect(secure!.headers[header], header).toBeTruthy();
    expect(secure!.headers["content-security-policy"]).toBe("default-src 'self'");
    expect(secure!.headers["x-frame-options"]?.toUpperCase()).toBe("DENY");
    const others = headers.data.pages.filter((p) => !isSecurePage(p.url));
    expect(others.length).toBeGreaterThanOrEqual(10);
    for (const p of others) for (const { header } of MISSING_RULES) expect(p.headers[header], `${p.url} ${header}`).toBeNull();
  });

  it("one grouped finding per missing header, with occurrences = pages missing it", () => {
    const missingCount = headers.data.pages.filter((p) => !isSecurePage(p.url)).length;
    for (const { header, rule } of MISSING_RULES) {
      // the no-https / HSTS rule must not be mistaken for a missing-header rule
      const f = findingsByRule(headers.findings, rule).filter((x) => !/cookie|https|hsts/i.test(x.ruleId));
      expect(f, `${header}: ${headers.findings.map((x) => x.ruleId).join(", ")}`).toHaveLength(1);
      expect(f[0].occurrences, header).toBe(missingCount);
      expect(f[0].recommendation.length, header).toBeGreaterThan(10);
      expect(findingIsOn(f[0], run, "/qa/secure-headers"), header).toBe(false);
    }
  });

  it("headers:no-https on the http fixture", () => {
    for (const p of headers.data.pages) expect(p.https, p.url).toBe(false);
    const f = findingsByRule(headers.findings, "headers:no-https");
    expect(f).toHaveLength(1);
    expect(["critical", "serious"]).toContain(f[0].severity);
  });

  it("insecure session cookie sid: no HttpOnly (serious) and no SameSite", () => {
    const home = headers.data.pages.find((p) => samePath(p.url, "/qa/"))!;
    expect(home).toBeTruthy();
    const sid = home.cookies.find((c) => c.name === "sid");
    expect(sid).toEqual({ name: "sid", secure: false, httpOnly: false, sameSite: null });
    const httpOnly = findingsByRule(headers.findings, /httponly/i).filter((f) => mentionsCookie(f, "sid"));
    expect(httpOnly, headers.findings.map((x) => x.ruleId).join(", ")).toHaveLength(1);
    expect(httpOnly[0].severity).toBe("serious"); // session-like name
    const sameSite = findingsByRule(headers.findings, /samesite/i).filter((f) => mentionsCookie(f, "sid"));
    expect(sameSite).toHaveLength(1);
  });

  it("good cookie prefs is not flagged for HttpOnly or SameSite", () => {
    const home = headers.data.pages.find((p) => samePath(p.url, "/qa/"))!;
    const prefs = home.cookies.find((c) => c.name === "prefs");
    expect(prefs).toMatchObject({ name: "prefs", httpOnly: true });
    expect(prefs!.sameSite?.toLowerCase()).toBe("lax");
    expect(findingsByRule(headers.findings, /httponly|samesite/i).filter((f) => mentionsCookie(f, "prefs"))).toEqual([]);
  });

  it("cookie values never appear anywhere in the run folder", () => {
    for (const p of headers.data.pages) for (const c of p.cookies) expect(Object.keys(c).sort()).toEqual(["httpOnly", "name", "sameSite", "secure"]);
    expect(filesContaining(run.runDir, "abc123")).toEqual([]);
  });

  it("is passive: sends no mutating request; summary counts match", () => {
    expect(env.site.mutations).toEqual([]);
    const counts = { critical: 0, serious: 0, moderate: 0, minor: 0, info: 0 };
    for (const f of headers.findings) counts[f.severity]++;
    expect(headers.summary.findingCounts).toEqual(counts);
  });
});

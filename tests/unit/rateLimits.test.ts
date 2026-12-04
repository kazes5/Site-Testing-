// Focused unit tests for the Phase 6 helpers: throttling signals, login-form detection, SQL
// error signatures, object-URL detection, content comparison, the intrusive guard and the
// cookie scrubber; plus option validation and catalog coverage for the four actions.
import { describe, expect, it } from "vitest";
import type { FormRecord } from "@/lib/extract/types";
import { idorAction } from "@/lib/actions/builtin/idor";
import { hasSqlError, injectionAction, xssMarker } from "@/lib/actions/builtin/injection";
import { attemptSignal, isLoginForm, rateLimitsAction, slowdownAt } from "@/lib/actions/builtin/rate-limits";
import { catalogEntry } from "@/lib/report/model/catalog";
import { RULES } from "@/lib/report/rules";
import { assertIntrusiveAllowed, contentSimilarity, isObjectUrl, looksLikeLoginUrl, makeScrubber } from "@/lib/security/common";
import type { SafetyDecision } from "@/lib/runs/types";

const field = (name: string, type = "text", label: string | null = null) => ({
  locator: `[name="${name}"]`, label, name, id: null, tag: "input" as const, type, required: false, disabled: false, visible: true, constraints: {},
});
const form = (fields: ReturnType<typeof field>[], submit = "Log in"): FormRecord => ({
  id: "f", locator: "#f", name: null, action: "https://x.example/login", method: "POST", enctype: null, fields, hiddenFieldCount: 0, submit: { locator: "button", label: submit },
});

describe("rate-limits helpers", () => {
  it("recognises 429, Retry-After, captcha and lockout messages, but not a plain wrong password", () => {
    const r = (status: number, body = "", headers: Record<string, string> = {}) => ({ status, body, headers });
    expect(attemptSignal(r(429))).toBe("429");
    expect(attemptSignal(r(200, "", { "retry-after": "30" }))).toBe("retry-after");
    const first = '<nav><a href="/login">Log in (rate limited)</a></nav><p role=alert>Wrong username or password</p>';
    expect(attemptSignal(r(200, '<div class="g-recaptcha"></div>'), first)).toBe("captcha");
    expect(attemptSignal(r(401, "<p>Too many failed attempts. Try again later.</p>"), first)).toBe("lockout-message");
    expect(attemptSignal(r(401, first), first)).toBeNull(); // "rate limited" in the nav is not new
    expect(attemptSignal(r(401, "<p>Too many failed attempts.</p>"))).toBeNull(); // first attempt: status and headers only
  });

  it("detects a clear slowdown only", () => {
    expect(slowdownAt([100, 110, 120, 130, 140])).toBeNull();
    expect(slowdownAt([100, 110, 120, 130, 2500, 3000])).toBe(4);
    expect(slowdownAt([100, 110, 120])).toBeNull();
  });

  it("login forms have exactly one password field and are not sign-up forms", () => {
    expect(isLoginForm(form([field("username"), field("password", "password")]))).toBe(true);
    expect(isLoginForm(form([field("q")], "Search"))).toBe(false);
    expect(isLoginForm(form([field("email"), field("pw", "password"), field("pw2", "password")], "Create account"))).toBe(false);
    expect(isLoginForm(form([field("email"), field("pw", "password")], "Sign up"))).toBe(false);
  });

  it("validates attempts (1–100, default 10)", () => {
    expect(rateLimitsAction.parseOptions!.call(rateLimitsAction, {})).toEqual({ attempts: 10, forms: [] });
    expect(() => rateLimitsAction.parseOptions!.call(rateLimitsAction, { attempts: 101 })).toThrow();
    expect(() => rateLimitsAction.parseOptions!.call(rateLimitsAction, { attempts: 0 })).toThrow();
  });
});

describe("injection and idor helpers", () => {
  it("uses an inert marker and recognises SQL error signatures", () => {
    expect(xssMarker("qi1")).toBe('<b data-qa-inj="qi1">qa-inj</b>');
    expect(hasSqlError("You have an error in your SQL syntax; check the manual")).toBe(true);
    expect(hasSqlError("ORA-01756: quoted string not properly terminated")).toBe(true);
    expect(hasSqlError("<h1>Product 1</h1>")).toBe(false);
    expect(injectionAction.parseOptions!.call(injectionAction, {})).toEqual({ maxTargets: 40 });
  });

  it("finds object ids in paths and queries", () => {
    expect(isObjectUrl("https://x.example/orders/1001")).toBe(true);
    expect(isObjectUrl("https://x.example/doc?id=3f2b1c9a-1d2e-4f5a-8b6c-7d8e9f0a1b2c")).toBe(true);
    expect(isObjectUrl("https://x.example/about")).toBe(false);
    expect(isObjectUrl("https://x.example/search?q=shoes")).toBe(false);
  });

  it("compares content by words and recognises login URLs", () => {
    expect(contentSimilarity("<h1>Order 1001</h1><p>Alice</p>", "<h1>Order  1001</h1>\n<p>Alice</p>")).toBe(1);
    expect(contentSimilarity("<p>Order 1001 Alice</p>", "<p>Not your invoice</p>")).toBeLessThan(0.5);
    expect(looksLikeLoginUrl("https://x.example/qa/app/login")).toBe(true);
    expect(looksLikeLoginUrl("https://x.example/qa/app/dashboard")).toBe(false);
  });

  it("idor needs a valid second session name", () => {
    expect(idorAction.parseOptions!.call(idorAction, {})).toMatchObject({ secondProfile: null });
    expect(() => idorAction.parseOptions!.call(idorAction, { secondProfile: "../etc" })).toThrow();
  });
});

describe("intrusive guard and secrets", () => {
  const safety = (over: Partial<SafetyDecision>): SafetyDecision => ({
    host: "x.example", hostLabel: "production", interactiveMode: "read-only", intrusiveAllowed: true,
    optIns: { formSubmissions: false, intrusive: true }, confirmedHost: "x.example", attestedAt: "", ...over,
  });
  it("refuses to run without the confirmed opt-in or on another host", () => {
    expect(() => assertIntrusiveAllowed({ url: "https://x.example/", safety: safety({}) })).not.toThrow();
    expect(() => assertIntrusiveAllowed({ url: "https://x.example/", safety: safety({ intrusiveAllowed: false }) })).toThrow();
    expect(() => assertIntrusiveAllowed({ url: "https://x.example/", safety: safety({ optIns: { formSubmissions: false, intrusive: false } }) })).toThrow();
    expect(() => assertIntrusiveAllowed({ url: "https://x.example/", safety: safety({ confirmedHost: null }) })).toThrow();
    expect(() => assertIntrusiveAllowed({ url: "https://other.example/", safety: safety({}) })).toThrow();
  });

  it("scrubs session values from text", () => {
    const scrub = makeScrubber([{ cookies: [{ name: "s", value: "demo-session", domain: "x", path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" }], origins: [] }]);
    expect(scrub("cookie: s=demo-session; x")).toBe("cookie: s=[REDACTED]; x");
  });
});

describe("catalog", () => {
  it("has rule entries and report texts for the four actions", () => {
    for (const id of ["auth-checks:exposed-when-logged-out", "idor:cross-user-access", "injection:reflected-unescaped", "injection:sql-error", "injection:server-error", "rate-limits:no-throttling"]) {
      expect(RULES[id]?.id).toBe(id);
    }
    expect(RULES["idor:cross-user-access"].defaultSeverity).toBe("critical");
    for (const id of ["auth-checks", "idor", "injection", "rate-limits"]) expect(catalogEntry(id)?.category).toBe("Security");
  });
});

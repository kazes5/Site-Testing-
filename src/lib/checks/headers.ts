// Pure analysis helpers for the `headers` action: CSP parsing, Set-Cookie flag parsing and
// the per-page rule evaluation. No browser code here, so it is cheap to unit test.

import type { HeaderCheckPage, HeaderGrade } from "../actions/results";
import { isSensitiveKey } from "../safety/redact";
import type { Severity } from "../actions/types";

export const CHECKED_HEADERS = [
  "content-security-policy",
  "strict-transport-security",
  "x-frame-options",
  "x-content-type-options",
  "referrer-policy",
  "permissions-policy",
] as const;

export type CookieFlags = HeaderCheckPage["cookies"][number];

/** "default-src 'self'; script-src a b" → { "default-src": ["'self'"], "script-src": ["a", "b"] } (first wins, as browsers do). */
export function parseCsp(value: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const part of value.split(";")) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    const name = tokens[0].toLowerCase();
    if (!(name in out)) out[name] = tokens.slice(1);
  }
  return out;
}

/**
 * Weak = script-src (or default-src) allows any origin (`*`) or inline script
 * ('unsafe-inline' without a nonce/hash, which would make browsers ignore it).
 * Returns the reasons, empty when the policy is fine.
 */
export function cspWeaknesses(value: string): string[] {
  const csp = parseCsp(value);
  const reasons: string[] = [];
  for (const directive of ["script-src", "default-src"]) {
    const sources = csp[directive];
    if (!sources) continue;
    const lower = sources.map((s) => s.toLowerCase());
    const hasNonceOrHash = lower.some((s) => /^'(nonce-|sha256-|sha384-|sha512-)/.test(s)) || lower.includes("'strict-dynamic'");
    if (lower.includes("*")) reasons.push(`${directive} allows any origin (*)`);
    if (lower.includes("'unsafe-inline'") && !hasNonceOrHash) reasons.push(`${directive} allows 'unsafe-inline'`);
  }
  return reasons;
}

/** Parses one Set-Cookie header value into its flags. The value is never returned. */
export function parseSetCookie(header: string): CookieFlags | null {
  const parts = header.split(";").map((p) => p.trim());
  const first = parts.shift() ?? "";
  const eq = first.indexOf("=");
  const name = (eq >= 0 ? first.slice(0, eq) : first).trim();
  if (!name) return null;
  let secure = false;
  let httpOnly = false;
  let sameSite: string | null = null;
  for (const attr of parts) {
    const [k, ...v] = attr.split("=");
    const key = k.trim().toLowerCase();
    if (key === "secure") secure = true;
    else if (key === "httponly") httpOnly = true;
    else if (key === "samesite") sameSite = v.join("=").trim() || null;
  }
  return { name, secure, httpOnly, sameSite };
}

export interface HeaderViolation {
  ruleId: string;
  severity: Severity;
  cookie?: string; // cookie rules: one finding per cookie name
  detail?: string;
}

/** Every rule a single page breaks. */
export function evaluatePage(page: HeaderCheckPage): HeaderViolation[] {
  const v: HeaderViolation[] = [];
  const h = page.headers;
  if (!page.https) v.push({ ruleId: "headers:no-https", severity: "serious" });
  if (page.https && !h["strict-transport-security"]) v.push({ ruleId: "headers:missing-hsts", severity: "moderate" });

  const csp = h["content-security-policy"];
  if (!csp) v.push({ ruleId: "headers:missing-csp", severity: "moderate" });
  else {
    const weak = cspWeaknesses(csp);
    if (weak.length) v.push({ ruleId: "headers:weak-csp", severity: "minor", detail: weak.join("; ") });
  }
  const frameAncestors = csp ? parseCsp(csp)["frame-ancestors"] : undefined;
  const xfo = h["x-frame-options"]?.trim().toUpperCase();
  const xfoOk = xfo === "DENY" || xfo === "SAMEORIGIN";
  if (!xfoOk && !frameAncestors) v.push({ ruleId: "headers:missing-frame-protection", severity: "moderate" });
  if ((h["x-content-type-options"] ?? "").trim().toLowerCase() !== "nosniff") v.push({ ruleId: "headers:missing-nosniff", severity: "minor" });
  if (!h["referrer-policy"]) v.push({ ruleId: "headers:missing-referrer-policy", severity: "minor" });

  for (const c of page.cookies) {
    if (!c.httpOnly) {
      v.push({ ruleId: "headers:cookie-no-httponly", severity: isSensitiveKey(c.name) ? "serious" : "minor", cookie: c.name });
    }
    if (page.https && !c.secure) v.push({ ruleId: "headers:cookie-no-secure", severity: "moderate", cookie: c.name });
    if (!c.sameSite) v.push({ ruleId: "headers:cookie-no-samesite", severity: "minor", cookie: c.name });
  }
  return v;
}

/** HSTS max-age below this (180 days) is graded weak. */
export const HSTS_MIN_MAX_AGE = 15_552_000;

/**
 * The backend verdict for every checked header of one page (Phase 3; the dashboard's header
 * matrix shows it instead of guessing). Consistent with evaluatePage: a header that triggers
 * a finding is "missing" or "weak". "n/a" = does not apply (HSTS on a plain-HTTP page).
 * Beyond the findings: an HSTS max-age under 180 days and a Referrer-Policy that leaks full
 * URLs are "weak", and a missing Permissions-Policy is "missing".
 */
export function gradeHeaders(page: Pick<HeaderCheckPage, "https" | "headers">): Record<string, HeaderGrade> {
  const val = (name: string) => page.headers[name]?.trim() || null;
  const grades: Record<string, HeaderGrade> = {};
  const csp = val("content-security-policy");

  grades["content-security-policy"] = !csp ? "missing" : cspWeaknesses(csp).length ? "weak" : "ok";

  const hsts = val("strict-transport-security");
  if (!page.https) grades["strict-transport-security"] = "n/a";
  else if (!hsts) grades["strict-transport-security"] = "missing";
  else {
    const m = /max-age\s*=\s*"?(\d+)/i.exec(hsts);
    grades["strict-transport-security"] = m && Number(m[1]) >= HSTS_MIN_MAX_AGE ? "ok" : "weak";
  }

  // frame-ancestors in the CSP supersedes X-Frame-Options (evaluatePage: no finding then).
  const xfo = val("x-frame-options")?.toUpperCase() ?? null;
  const frameAncestors = csp ? parseCsp(csp)["frame-ancestors"] : undefined;
  grades["x-frame-options"] = xfo === "DENY" || xfo === "SAMEORIGIN" || frameAncestors ? "ok" : xfo ? "weak" : "missing";

  const nosniff = val("x-content-type-options");
  grades["x-content-type-options"] = !nosniff ? "missing" : nosniff.toLowerCase() === "nosniff" ? "ok" : "weak";

  const referrer = val("referrer-policy")?.toLowerCase() ?? null;
  grades["referrer-policy"] = !referrer ? "missing" : /unsafe-url|no-referrer-when-downgrade/.test(referrer) ? "weak" : "ok";

  grades["permissions-policy"] = val("permissions-policy") ? "ok" : "missing";
  return grades;
}

export const RULE_TEXT: Record<string, { title: string; description: string; recommendation: string }> = {
  "headers:no-https": {
    title: "Page served over plain HTTP",
    description: "The page is not served over HTTPS, so anyone on the network can read or change it, including forms and cookies.",
    recommendation: "Serve every page over HTTPS and redirect http:// requests to https:// with a 301.",
  },
  "headers:missing-hsts": {
    title: "Missing Strict-Transport-Security (HSTS)",
    description: "Without HSTS, a visitor's first request can be downgraded to HTTP by an attacker on the network.",
    recommendation: 'Send "Strict-Transport-Security: max-age=31536000; includeSubDomains" on every HTTPS response.',
  },
  "headers:missing-csp": {
    title: "Missing Content-Security-Policy",
    description: "Without a CSP, any injected script runs with full access to the page, which makes XSS bugs far more damaging.",
    recommendation: "Add a Content-Security-Policy header, starting from \"default-src 'self'\" and allowing only the origins you need (try Content-Security-Policy-Report-Only first).",
  },
  "headers:weak-csp": {
    title: "Content-Security-Policy is too permissive",
    description: "The CSP allows inline scripts or scripts from any origin, so it gives little protection against XSS.",
    recommendation: "Remove 'unsafe-inline' and * from script-src/default-src; use nonces or hashes for the inline scripts you need.",
  },
  "headers:missing-frame-protection": {
    title: "Page can be framed by other sites (clickjacking)",
    description: "Neither X-Frame-Options nor a CSP frame-ancestors directive is set, so other sites can embed the page in an invisible frame.",
    recommendation: "Send \"X-Frame-Options: DENY\" (or SAMEORIGIN) or add \"frame-ancestors 'self'\" to the CSP.",
  },
  "headers:missing-nosniff": {
    title: "Missing X-Content-Type-Options: nosniff",
    description: "Browsers may guess (sniff) content types, which can turn an uploaded file into executable script.",
    recommendation: 'Send "X-Content-Type-Options: nosniff" on every response.',
  },
  "headers:missing-referrer-policy": {
    title: "Missing Referrer-Policy",
    description: "Without a Referrer-Policy, full URLs (which may contain tokens or personal data) can leak to other sites through the Referer header.",
    recommendation: 'Send "Referrer-Policy: strict-origin-when-cross-origin" (or stricter).',
  },
  "headers:cookie-no-httponly": {
    title: "Cookie readable by JavaScript (no HttpOnly)",
    description: "The cookie is set without HttpOnly, so any script on the page, including injected ones, can read and steal it.",
    recommendation: "Add the HttpOnly flag to the cookie unless client-side code really needs to read it.",
  },
  "headers:cookie-no-secure": {
    title: "Cookie sent over plain HTTP (no Secure)",
    description: "The cookie is set without the Secure flag, so the browser also sends it over unencrypted connections.",
    recommendation: "Add the Secure flag to every cookie set on an HTTPS site.",
  },
  "headers:cookie-no-samesite": {
    title: "Cookie without SameSite",
    description: "The cookie has no SameSite attribute, so its cross-site behaviour depends on browser defaults and it may be sent with cross-site requests (CSRF).",
    recommendation: "Set SameSite=Lax (or Strict) on the cookie; use SameSite=None; Secure only when cross-site use is required.",
  },
};

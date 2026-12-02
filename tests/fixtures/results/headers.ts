import type { HeaderCheckPage, HeadersData } from "../../../src/lib/actions/results";
import type { ActionResultResponse as ActionResult } from "../../../src/lib/actions/results";
import { SAMPLE_PAGES, SamplePageId, finding, result } from "./common";

const CHECKED = [
  "strict-transport-security",
  "content-security-policy",
  "x-frame-options",
  "x-content-type-options",
  "referrer-policy",
  "permissions-policy",
] as const;

const none = (): Record<string, string | null> => Object.fromEntries(CHECKED.map((h) => [h, null]));

const page = (pageId: SamplePageId, headers: Record<string, string | null> = none(), cookies: HeaderCheckPage["cookies"] = []): HeaderCheckPage => ({
  pageId,
  url: SAMPLE_PAGES[pageId],
  https: false,
  headers,
  cookies,
});

const pages: HeaderCheckPage[] = [
  // Extra case beyond the fixture: a weak Referrer-Policy and a trivially permissive CSP.
  page(
    "qa",
    { ...none(), "content-security-policy": "default-src * 'unsafe-inline'", "referrer-policy": "unsafe-url" },
    [
      { name: "sid", secure: false, httpOnly: false, sameSite: null },
      { name: "prefs", secure: false, httpOnly: true, sameSite: "Lax" },
    ]
  ),
  page("qa-broken-links"),
  page("qa-console"),
  page("qa-signup"),
  page("qa-signup-js"),
  page("qa-signup-novalidate"),
  page("qa-account"),
  page("qa-secure-headers", {
    "content-security-policy": "default-src 'self'",
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "camera=()",
    "strict-transport-security": "max-age=31536000",
  }),
];

// Backend grades (Phase 3) on one page; the UI shows these instead of its own guess. Here the
// backend calls the minimal Permissions-Policy weak, which the UI's guess would rate ok.
pages[pages.length - 1].grades = {
  "strict-transport-security": "n/a",
  "content-security-policy": "ok",
  "x-frame-options": "ok",
  "x-content-type-options": "ok",
  "referrer-policy": "ok",
  "permissions-policy": "weak",
};

const missingOn = (h: string) => pages.filter((p) => p.headers[h] === null);

const perPage = (
  ruleId: string,
  header: string,
  severity: "moderate" | "minor",
  title: string,
  description: string,
  recommendation: string,
  helpUrl: string
) =>
  missingOn(header).map((p) =>
    finding("headers", { ruleId, severity, title, description, recommendation, helpUrl, url: p.url, pageId: p.pageId })
  );

const findings = [
  finding("headers", {
    ruleId: "headers:no-https",
    severity: "serious",
    title: "Site is served over plain HTTP",
    description: "Pages load over http://, so traffic (including cookies and form data) can be read or changed on the network.",
    recommendation: "Serve every page over HTTPS and redirect http:// to https:// with a 301, then add Strict-Transport-Security.",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/Security/Transport_Layer_Security",
    url: SAMPLE_PAGES.qa,
    pageId: "qa",
    occurrences: pages.length,
  }),
  ...perPage(
    "headers:missing-csp",
    "content-security-policy",
    "moderate",
    "No Content-Security-Policy",
    "Without a CSP the browser runs any script injected into the page, which makes XSS bugs much easier to exploit.",
    "Add a Content-Security-Policy header, starting with default-src 'self' and listing the hosts you need.",
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP"
  ),
  finding("headers", {
    ruleId: "headers:weak-csp",
    severity: "moderate",
    title: "Content-Security-Policy is trivially permissive",
    description: "The policy allows scripts from any host (*) and inline scripts ('unsafe-inline'), so it gives almost no protection.",
    recommendation: "Remove * and 'unsafe-inline'; use nonces or hashes for the inline scripts you need.",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy",
    url: SAMPLE_PAGES.qa,
    pageId: "qa",
    evidence: { snippet: "content-security-policy: default-src * 'unsafe-inline'" },
  }),
  ...perPage(
    "headers:missing-x-frame-options",
    "x-frame-options",
    "moderate",
    "Page can be framed by other sites",
    "Neither X-Frame-Options nor CSP frame-ancestors is set, so other sites can embed the page (clickjacking).",
    "Send X-Frame-Options: DENY (or SAMEORIGIN), or CSP frame-ancestors 'self'.",
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/X-Frame-Options"
  ),
  ...perPage(
    "headers:missing-x-content-type-options",
    "x-content-type-options",
    "minor",
    "No X-Content-Type-Options",
    "Browsers may guess (sniff) the content type of responses, which can turn uploads into scripts.",
    "Send X-Content-Type-Options: nosniff on every response.",
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/X-Content-Type-Options"
  ),
  finding("headers", {
    ruleId: "headers:weak-referrer-policy",
    severity: "minor",
    title: "Referrer-Policy leaks full URLs",
    description: "Referrer-Policy: unsafe-url sends the full URL, including query strings, to every site the page links to.",
    recommendation: "Use strict-origin-when-cross-origin (the browser default) or stricter.",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Referrer-Policy",
    url: SAMPLE_PAGES.qa,
    pageId: "qa",
    evidence: { snippet: "referrer-policy: unsafe-url" },
  }),
  finding("headers", {
    ruleId: "headers:insecure-cookie",
    severity: "moderate",
    title: "Cookie “sid” lacks HttpOnly, Secure and SameSite",
    description: "The session-like cookie “sid” can be read by page scripts, is sent over plain HTTP and is attached to cross-site requests.",
    recommendation: "Set the cookie with HttpOnly; Secure; SameSite=Lax (or Strict).",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Cookies#restrict_access_to_cookies",
    url: SAMPLE_PAGES.qa,
    pageId: "qa",
    locator: "cookie:sid",
  }),
];

export const headersResult: ActionResult<HeadersData> = result(
  "headers",
  findings,
  { pages },
  {
    metrics: [
      { label: "Pages checked", value: pages.length },
      { label: "Fully protected", value: 1, tone: "warn" },
      { label: "Insecure cookies", value: 1, tone: "bad" },
    ],
  }
);

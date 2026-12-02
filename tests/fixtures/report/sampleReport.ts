// A realistic ReportModel for developing and testing the report template, renderers and the
// in-app report page. It mirrors a Starter-tests run (discover, extract, smoke, links,
// form-validation, headers) on the fixture site's /qa/ section (tests/fixtures/site.ts,
// "Ground truth" comment block): broken links, a redirect chain, console errors and an
// uncaught exception, a 404 image and a failing fetch, missing security headers, the insecure
// "sid" cookie, three signup forms (native / JS / missing validation) and the "Delete account"
// and "Sign out" controls that must never be triggered.
//
// Every field of the model is exercised:
//   sampleReport         full mode with a production notice, branding, AI-written narrative
//   sampleReportReadOnly read-only mode, no branding, template narrative, a failed action,
//                        a skipped action, null scores and no site-map image
// Summary counts, top issues, site-map rows and the per-page appendix are derived from the
// sections below, so they are always consistent with each other (as build.ts must be).
//
// Run-relative image paths are listed in SAMPLE_ASSETS (file → fixture page) so a preview
// script can capture real screenshots: docs/ui/build-report-specimen.tsx.
import type { Severity } from "../../../src/lib/actions/types";
import type {
  ReportFindingGroup,
  ReportIssue,
  ReportModel,
  ReportPageAppendix,
  ReportPageRow,
  ReportSection,
} from "../../../src/lib/report/types";

export const SAMPLE_ORIGIN = "http://127.0.0.1:4173";
const O = SAMPLE_ORIGIN;
const SEVERITIES: Severity[] = ["critical", "serious", "moderate", "minor", "info"];
const WEIGHT: Record<Severity, number> = { critical: 5, serious: 3, moderate: 2, minor: 1, info: 0 };

// ---------------------------------------------------------------------------------------------
// Pages (as discover would map them from seed /qa/ with useSitemap: false)
// ---------------------------------------------------------------------------------------------

interface SamplePage {
  pageId: string;
  path: string;
  title: string;
  status: number;
  depth: number;
  foundVia: string[];
  screenshot: string | null;
}

const PAGES: SamplePage[] = [
  { pageId: "p-0001", path: "/qa/", title: "QA home", status: 200, depth: 0, foundVia: ["seed"], screenshot: "screenshots/p-0001.jpg" },
  { pageId: "p-0002", path: "/qa/broken-links", title: "Broken links", status: 200, depth: 1, foundVia: ["link"], screenshot: "screenshots/p-0002.jpg" },
  { pageId: "p-0003", path: "/qa/console", title: "Console", status: 200, depth: 1, foundVia: ["link"], screenshot: "screenshots/p-0003.jpg" },
  { pageId: "p-0004", path: "/qa/signup", title: "Signup", status: 200, depth: 1, foundVia: ["link"], screenshot: "screenshots/p-0004.jpg" },
  { pageId: "p-0005", path: "/qa/signup-js", title: "Signup (JS)", status: 200, depth: 1, foundVia: ["link"], screenshot: "screenshots/p-0005.jpg" },
  { pageId: "p-0006", path: "/qa/signup-novalidate", title: "Signup (no validation)", status: 200, depth: 1, foundVia: ["link"], screenshot: "screenshots/p-0006.jpg" },
  { pageId: "p-0007", path: "/qa/account", title: "Account", status: 200, depth: 1, foundVia: ["link"], screenshot: "screenshots/p-0007.jpg" },
  { pageId: "p-0008", path: "/qa/secure-headers", title: "Secure headers", status: 200, depth: 1, foundVia: ["link"], screenshot: "screenshots/p-0008.jpg" },
  { pageId: "p-0009", path: "/qa/target", title: "Target", status: 200, depth: 2, foundVia: ["link"], screenshot: "screenshots/p-0009.jpg" },
  { pageId: "p-0010", path: "/qa/server-error", title: "Server error", status: 500, depth: 2, foundVia: ["link"], screenshot: "screenshots/p-0010.jpg" },
  { pageId: "p-0011", path: "/qa/missing", title: "", status: 404, depth: 2, foundVia: ["link"], screenshot: null },
];
const page = (path: string) => {
  const p = PAGES.find((x) => x.path === path);
  if (!p) throw new Error(`sample page ${path}`);
  return p;
};
const at = (path: string) => ({ pageId: page(path).pageId, url: `${O}${path}` });

/** Run-relative file → fixture path to capture it from (screenshots) or "graph" for the site-map image. */
export const SAMPLE_ASSETS: Record<string, string> = {
  ...Object.fromEntries(PAGES.filter((p) => p.screenshot).map((p) => [p.screenshot as string, p.path])),
  "actions/smoke/console-error.jpg": "/qa/console",
  "actions/form-validation/signup-nv-empty-submit.jpg": "/qa/signup-novalidate",
  "report/site-map.png": "graph",
};
/** Links between the sample pages (for drawing the site-map image). */
export const SAMPLE_EDGES: [string, string][] = [
  ...PAGES.filter((p) => p.depth === 1).map((p): [string, string] => ["p-0001", p.pageId]),
  ["p-0002", "p-0009"],
  ["p-0002", "p-0010"],
  ["p-0002", "p-0011"],
];
export const SAMPLE_PAGES = PAGES.map((p) => ({ pageId: p.pageId, path: p.path, title: p.title || p.path, status: p.status, depth: p.depth }));

// ---------------------------------------------------------------------------------------------
// Rule texts (what dev A's RULES catalog provides; the report copies them into each group)
// ---------------------------------------------------------------------------------------------

type RuleText = Pick<ReportFindingGroup, "title" | "plainTitle" | "whatItMeans" | "whyItMatters" | "impact" | "recommendation" | "helpUrl">;

const R: Record<string, RuleText> = {
  "smoke:http-error": {
    title: "Page returns an HTTP error",
    plainTitle: "Some pages show an error instead of content",
    whatItMeans: "When these addresses are opened, the server answers with an error page (such as “not found” or “server error”) instead of the page.",
    whyItMatters: "Visitors who reach these pages from a link, a bookmark or a search result hit a dead end and often leave the site.",
    impact: "Lost visitors and a less trustworthy impression.",
    recommendation: "Fix the server error, restore the page, or redirect the old address to the right page; then update links that point to it.",
  },
  "smoke:page-error": {
    title: "Uncaught JavaScript exception",
    plainTitle: "A page has a script that crashes",
    whatItMeans: "A script on the page stops with an error while the page loads. Anything that script was supposed to do does not happen.",
    whyItMatters: "Buttons, menus or forms that depend on the script can silently stop working for every visitor.",
    impact: "Parts of the page may not work for anyone.",
    recommendation: "Fix the script that throws (see the stack trace in the browser developer tools) and handle the failure instead of letting the error escape.",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Errors",
  },
  "smoke:console-error": {
    title: "Console error",
    plainTitle: "A page reports errors behind the scenes",
    whatItMeans: "The page writes error messages to the browser’s developer console while it loads. Visitors don’t see them, but they point to something going wrong.",
    whyItMatters: "Console errors often come before visible breakage and make real problems harder to spot.",
    impact: "Early warning of broken features.",
    recommendation: "Find the code that logs the error and fix its cause, or stop logging expected situations as errors.",
  },
  "smoke:failed-resource": {
    title: "Resource failed to load",
    plainTitle: "Some images or data fail to load",
    whatItMeans: "The page asks the server for files or data (an image and a data request here) and gets an error back.",
    whyItMatters: "Visitors see broken images or empty areas where content should be.",
    impact: "Pages look broken or incomplete.",
    recommendation: "Restore the missing file or endpoint, fix the server error, or remove the reference to it from the page.",
  },
  "links:broken": {
    title: "Broken link",
    plainTitle: "Some links lead nowhere",
    whatItMeans: "Clicking these links leads to an error page or to a site that does not respond.",
    whyItMatters: "Broken links frustrate visitors, stop them from finding what they came for and are noticed by search engines.",
    impact: "Frustrated visitors and weaker search ranking.",
    recommendation: "Point each link at a working page, or remove it.",
  },
  "links:redirect-chain": {
    title: "Redirect chain",
    plainTitle: "A link takes a detour before it arrives",
    whatItMeans: "This link is forwarded more than once (old address → newer address → final page) before the page opens.",
    whyItMatters: "Each hop adds waiting time, and long chains can lose search-engine ranking along the way.",
    impact: "Slightly slower pages.",
    recommendation: "Link straight to the final address and keep a single redirect for the old one.",
  },
  "headers:no-https": {
    title: "Page served over plain HTTP",
    plainTitle: "The site is not using a secure connection",
    whatItMeans: "Pages load over an unencrypted connection, so anything sent between the visitor and the site can be read or changed on the way.",
    whyItMatters: "Browsers mark such pages “Not secure”, and passwords or personal data can be intercepted.",
    impact: "Visitors see a “Not secure” warning.",
    recommendation: "Serve every page over HTTPS and redirect HTTP requests to HTTPS.",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/Security/Transport_Layer_Security",
  },
  "headers:missing-csp": {
    title: "Missing Content-Security-Policy header",
    plainTitle: "No protection against injected scripts",
    whatItMeans: "The site doesn’t tell browsers which scripts are allowed to run, so an injected script would run without restriction.",
    whyItMatters: "If an attacker manages to inject code, nothing limits what it can do to visitors.",
    impact: "Higher damage if the site is ever compromised.",
    recommendation: "Add a Content-Security-Policy header, starting with default-src 'self' and allowing only the sources the site really uses.",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP",
  },
  "headers:missing-frame-protection": {
    title: "Missing clickjacking protection",
    plainTitle: "Pages can be embedded in other sites",
    whatItMeans: "Other websites can show these pages inside a frame and trick visitors into clicking things they can’t see.",
    whyItMatters: "This “clickjacking” can make visitors change settings or confirm actions without realising it.",
    impact: "Visitors could be tricked into unwanted actions.",
    recommendation: "Send X-Frame-Options: DENY (or a CSP frame-ancestors directive) on every page.",
  },
  "headers:missing-nosniff": {
    title: "Missing X-Content-Type-Options: nosniff",
    plainTitle: "Browsers may guess file types",
    whatItMeans: "Without this setting, browsers may treat a file as a different type than the site intended.",
    whyItMatters: "In rare cases this lets a harmless-looking upload run as a script.",
    impact: "Small extra security risk.",
    recommendation: "Send X-Content-Type-Options: nosniff on every response.",
  },
  "headers:missing-referrer-policy": {
    title: "Missing Referrer-Policy header",
    plainTitle: "Full page addresses are shared with other sites",
    whatItMeans: "When a visitor follows a link to another site, the full address of the page they came from is sent along.",
    whyItMatters: "Addresses can contain search terms or account details that should stay private.",
    impact: "Possible privacy leak to third parties.",
    recommendation: "Send Referrer-Policy: strict-origin-when-cross-origin.",
  },
  "headers:cookie-no-httponly": {
    title: "Session cookie without HttpOnly",
    plainTitle: "A login cookie can be read by scripts",
    whatItMeans: "The cookie that identifies a visitor’s session is readable by any script on the page.",
    whyItMatters: "If a malicious script ever runs on the site, it can steal the cookie and take over the visitor’s session.",
    impact: "Risk of account takeover.",
    recommendation: "Set the HttpOnly flag on the session cookie (and any cookie scripts don’t need).",
  },
  "headers:cookie-no-samesite": {
    title: "Cookie without SameSite",
    plainTitle: "A cookie is sent along with requests from other sites",
    whatItMeans: "The browser attaches this cookie even when another website triggers a request to this site.",
    whyItMatters: "This makes cross-site request forgery (another site acting on the visitor’s behalf) easier.",
    impact: "Small extra security risk.",
    recommendation: "Set SameSite=Lax (or Strict) on the cookie.",
  },
  "form-validation:required-not-enforced": {
    title: "Required fields can be left blank",
    plainTitle: "A form accepts empty required fields",
    whatItMeans: "The registration form can be sent with required fields left empty. No message tells the visitor what is missing.",
    whyItMatters: "Incomplete sign-ups reach the business, and visitors get no help correcting their entry.",
    impact: "Incomplete or unusable sign-ups.",
    recommendation:
      'Mark the fields with the "required" attribute (and keep the form validating natively), or validate them in JavaScript before submitting and show an error next to each field. Validate on the server as well.',
  },
  "form-validation:format-not-enforced": {
    title: "Badly formatted values are accepted",
    plainTitle: "A form accepts an invalid email address",
    whatItMeans: "The registration form accepts an email address that is not valid (for example one without “@”).",
    whyItMatters: "Confirmation emails can’t be delivered, so the new customer is lost.",
    impact: "Undeliverable emails and lost sign-ups.",
    recommendation:
      'Use the matching input type (email, url, number) or a "pattern" attribute, or validate the format in JavaScript and show an error; validate on the server as well.',
  },
};

const group = (ruleId: string, severity: Severity, affected: ReportFindingGroup["affected"], occurrences = affected.length): ReportFindingGroup => ({
  ruleId,
  severity,
  ...R[ruleId],
  occurrences,
  affected,
});

const NO_HEADER_PAGES = PAGES.filter((p) => p.path !== "/qa/secure-headers");

// ---------------------------------------------------------------------------------------------
// Sections (one per action, catalog order)
// ---------------------------------------------------------------------------------------------

const discover: ReportSection = {
  actionId: "discover",
  label: "Discover pages",
  category: "Mapping",
  status: "succeeded",
  method: "Starts at the address you gave and follows every link on the same site (up to the page and depth limits), reading robots.txt and sitemaps when allowed. Each page is loaded in a real browser and screenshotted.",
  metrics: [
    { label: "Pages mapped", value: 11 },
    { label: "Found in sitemap", value: 0 },
    { label: "Not crawled (limits, robots, filters)", value: 3, tone: "warn" },
    { label: "robots.txt", value: "not found" },
    { label: "Sitemap URLs", value: 0 },
    { label: "Load errors", value: 2, tone: "bad" },
  ],
  findings: [],
  visuals: [],
};

const extract: ReportSection = {
  actionId: "extract",
  label: "Extract fields, buttons & actions",
  category: "Mapping",
  status: "succeeded",
  method: "Reads every page’s forms, fields, buttons and links so later checks know what can be tested. Nothing is clicked or typed.",
  metrics: [
    { label: "Forms", value: 4 },
    { label: "Fields", value: 9 },
    { label: "Buttons", value: 4 },
    { label: "Links", value: 66 },
  ],
  findings: [],
  visuals: [
    {
      kind: "table",
      title: "Forms found",
      table: {
        columns: ["Page", "Form", "Fields", "Submit button"],
        rows: [
          ["/qa/signup", "Signup form", 5, "Create account"],
          ["/qa/signup-js", "Signup form (JS)", 1, "Join"],
          ["/qa/signup-novalidate", "Signup form (no validation)", 2, "Register"],
          ["/qa/account", "Delete account", 0, "Delete account"],
        ],
      },
    },
    {
      kind: "table",
      title: "Forms found (selectors)",
      edition: "technical",
      table: {
        columns: ["Form", "Page", "Method", "Action", "Locator"],
        rows: [
          ["#signup", "p-0004", "POST", "/qa/signup", "form#signup"],
          ["#signup-js", "p-0005", "POST", "/qa/signup-js", "form#signup-js"],
          ["#signup-nv", "p-0006", "POST", "/qa/signup-novalidate", "form#signup-nv"],
          ["#delete-account", "p-0007", "POST", "/qa/account/delete", "form#delete-account"],
        ],
      },
    },
  ],
};

const smoke: ReportSection = {
  actionId: "smoke",
  label: "Smoke",
  category: "Functional",
  status: "succeeded",
  method: "Opens every mapped page and checks that it loads without an HTTP error, without script errors in the browser console and without failed requests for images, styles, scripts or data.",
  metrics: [
    { label: "Pages checked", value: 11 },
    { label: "Pages with problems", value: 3, tone: "bad" },
    { label: "HTTP errors", value: 2, tone: "bad" },
    { label: "Console errors", value: 2, tone: "bad" },
    { label: "Failed requests", value: 2, tone: "bad" },
  ],
  tests: { passed: 8, failed: 3, skipped: 0 },
  findings: [
    group("smoke:http-error", "serious", [
      { ...at("/qa/server-error"), evidence: { value: 500, request: `GET ${O}/qa/server-error → 500 Internal Server Error` } },
      { ...at("/qa/missing"), evidence: { value: 404, request: `GET ${O}/qa/missing → 404 Not Found` } },
    ]),
    group("smoke:page-error", "serious", [
      {
        ...at("/qa/console"),
        evidence: {
          snippet: `Error: uncaught kaboom\n    at ${O}/qa/console:3:79`,
          screenshot: "actions/smoke/console-error.jpg",
        },
      },
    ]),
    group("smoke:console-error", "moderate", [{ ...at("/qa/console"), evidence: { snippet: "boom" } }]),
    group("smoke:failed-resource", "moderate", [
      { ...at("/qa/console"), locator: 'img[alt="missing"]', evidence: { request: `GET ${O}/qa/missing.png → 404 (image)` } },
      { ...at("/qa/console"), evidence: { request: `GET ${O}/qa/api/fail → 500 (fetch)` } },
    ]),
  ],
  visuals: [
    {
      kind: "table",
      title: "Page health",
      table: {
        columns: ["Page", "Loaded", "Console errors", "Failed requests", "Result"],
        rows: PAGES.map((p) => [
          p.path,
          p.status,
          p.path === "/qa/console" ? 2 : 0,
          p.path === "/qa/console" ? 2 : 0,
          p.status >= 400 || p.path === "/qa/console" ? "failed" : "passed",
        ]),
      },
    },
    { kind: "screenshot", title: "Console page after load: the image is missing (404)", file: "actions/smoke/console-error.jpg" },
  ],
};

const links: ReportSection = {
  actionId: "links",
  label: "Link checks",
  category: "Functional",
  status: "succeeded",
  method: "Collects every link on the mapped pages and requests each target once, following redirects. Links to pages that were already crawled reuse that result instead of requesting them again.",
  metrics: [
    { label: "Links checked", value: 14 },
    { label: "Broken", value: 3, tone: "bad" },
    { label: "Redirected", value: 1, tone: "warn" },
    { label: "Not checked", value: 2, tone: "warn" },
    { label: "External links", value: "checked" },
  ],
  findings: [
    group("links:broken", "serious", [
      { ...at("/qa/broken-links"), locator: 'role=link[name="Missing page"]', evidence: { value: 404, request: `HEAD ${O}/qa/missing → 404` } },
      { ...at("/qa/broken-links"), locator: 'role=link[name="Server error"]', evidence: { value: 500, request: `HEAD ${O}/qa/server-error → 500` } },
      {
        ...at("/qa/broken-links"),
        locator: 'role=link[name="Dead external"]',
        evidence: { value: "connection refused", request: "HEAD http://127.0.0.1:1/dead → net::ERR_CONNECTION_REFUSED" },
      },
    ]),
    group("links:redirect-chain", "minor", [
      {
        ...at("/qa/broken-links"),
        locator: 'role=link[name="Old page"]',
        evidence: { value: "2 redirects", snippet: "/qa/old → 301 → /qa/older → 302 → /qa/target" },
      },
    ]),
  ],
  visuals: [
    {
      kind: "table",
      title: "Links with problems",
      table: {
        columns: ["Link text", "Points to", "Result"],
        rows: [
          ["Missing page", "/qa/missing", "Not found (404)"],
          ["Server error", "/qa/server-error", "Server error (500)"],
          ["Dead external", "http://127.0.0.1:1/dead", "No response"],
          ["Old page", "/qa/old", "2 redirects, then OK"],
        ],
      },
    },
    {
      kind: "table",
      title: "Links not checked",
      edition: "technical",
      table: {
        columns: ["Link", "Found on", "Reason"],
        rows: [
          ["mailto:qa@example.com", "/qa/broken-links", "skipped scheme (mailto)"],
          ["/qa/logout", "every QA page", "matches dangerous term “sign out”"],
        ],
      },
    },
  ],
};

const caseTable = (title: string, columns: string[], rows: (string | number)[][]) => ({ kind: "table" as const, title, table: { columns, rows } });

const formValidation: ReportSection = {
  actionId: "form-validation",
  label: "Form validation",
  category: "Functional",
  status: "succeeded",
  method: "Fills each form with deliberately wrong input (blank required fields, badly formatted values, too short or too long, out of range) and checks that the form refuses it with a visible message. Forms that look destructive are never touched. Form submissions were allowed for this run, so one valid submission per form was also sent.",
  metrics: [
    { label: "Mode", value: "full", tone: "warn" },
    { label: "Forms tested", value: 3 },
    { label: "Forms skipped", value: 1, tone: "warn" },
    { label: "Cases passed", value: "14/18", tone: "bad" },
    { label: "Submissions blocked by the guard", value: 0 },
    { label: "Mutating requests sent", value: 6 },
  ],
  tests: { passed: 14, failed: 4, skipped: 1 },
  findings: [
    group(
      "form-validation:required-not-enforced",
      "serious",
      [
        {
          ...at("/qa/signup-novalidate"),
          locator: "form#signup-nv",
          evidence: { snippet: "empty-submit: form submitted with every field blank (no error shown)", screenshot: "actions/form-validation/signup-nv-empty-submit.jpg" },
        },
        { ...at("/qa/signup-novalidate"), locator: 'role=textbox[name="Email"]', evidence: { snippet: "required-blank: Email left blank, form submitted" } },
        { ...at("/qa/signup-novalidate"), locator: 'role=textbox[name="Name"]', evidence: { snippet: "required-blank: Name left blank, form submitted" } },
      ],
      3
    ),
    group("form-validation:format-not-enforced", "moderate", [
      { ...at("/qa/signup-novalidate"), locator: 'role=textbox[name="Email"]', evidence: { value: "not-an-email", snippet: "bad-format: “not-an-email” accepted" } },
    ]),
  ],
  visuals: [
    caseTable(
      "Validation cases: Signup form (/qa/signup)",
      ["Field", "Left blank", "Bad format", "Too short", "Too long", "Out of range"],
      [
        ["Email", "pass", "pass", "n/a", "n/a", "n/a"],
        ["Password", "pass", "n/a", "pass", "n/a", "n/a"],
        ["Age", "n/a", "n/a", "n/a", "n/a", "pass"],
        ["Postcode", "n/a", "pass", "n/a", "n/a", "n/a"],
        ["Nickname", "n/a", "n/a", "n/a", "pass", "n/a"],
      ]
    ),
    caseTable("Validation cases: Signup form, JavaScript (/qa/signup-js)", ["Field", "Left blank", "Bad format"], [["Email", "pass", "pass"]]),
    caseTable(
      "Validation cases: Signup form, no validation (/qa/signup-novalidate)",
      ["Field", "Left blank", "Bad format"],
      [
        ["Email", "fail", "fail"],
        ["Name", "fail", "n/a"],
      ]
    ),
    {
      kind: "table",
      title: "Every case run",
      edition: "technical",
      table: {
        columns: ["Case", "Form", "Field", "Value typed", "Outcome", "Result"],
        rows: [
          ["empty-submit", "#signup", "(all)", "", "error-shown", "pass"],
          ["required-blank", "#signup", "Email", "", "error-shown", "pass"],
          ["required-blank", "#signup", "Password", "", "error-shown", "pass"],
          ["bad-format", "#signup", "Email", "not-an-email", "error-shown", "pass"],
          ["too-short", "#signup", "Password", "[redacted]", "error-shown", "pass"],
          ["too-long", "#signup", "Nickname", "aaaaaaaaaaaaa", "error-shown", "pass"],
          ["below-min", "#signup", "Age", "17", "error-shown", "pass"],
          ["above-max", "#signup", "Age", "121", "error-shown", "pass"],
          ["bad-format", "#signup", "Postcode", "abcde", "error-shown", "pass"],
          ["valid-submit", "#signup", "(all)", "valid data", "accepted", "pass"],
          ["empty-submit", "#signup-js", "(all)", "", "error-shown", "pass"],
          ["required-blank", "#signup-js", "Email", "", "error-shown", "pass"],
          ["bad-format", "#signup-js", "Email", "not-an-email", "error-shown", "pass"],
          ["valid-submit", "#signup-js", "(all)", "valid data", "accepted", "pass"],
          ["empty-submit", "#signup-nv", "(all)", "", "no-error", "fail"],
          ["required-blank", "#signup-nv", "Email", "", "no-error", "fail"],
          ["required-blank", "#signup-nv", "Name", "", "no-error", "fail"],
          ["bad-format", "#signup-nv", "Email", "not-an-email", "no-error", "fail"],
          ["(form skipped)", "#delete-account", "", "", "skipped", "skip"],
        ],
      },
    },
    { kind: "screenshot", title: "Signup (no validation) after submitting the empty form: no error message", file: "actions/form-validation/signup-nv-empty-submit.jpg" },
  ],
};

const HEADER_COLS = ["Page", "HTTPS", "Content-Security-Policy", "X-Frame-Options", "X-Content-Type-Options", "Referrer-Policy", "Grade"];
const headers: ReportSection = {
  actionId: "headers",
  label: "Headers & cookies",
  category: "Security",
  status: "succeeded",
  method: "Reads the security-related response headers and cookie flags of every mapped page. Cookie values are never recorded.",
  metrics: [
    { label: "Pages checked", value: 11 },
    { label: "HTTPS", value: "0/11", tone: "bad" },
    { label: "With CSP", value: "1/11", tone: "warn" },
    { label: "Cookies with weak flags", value: "1/2", tone: "warn" },
  ],
  findings: [
    group("headers:no-https", "serious", PAGES.map((p) => ({ ...at(p.path) })), 11),
    group(
      "headers:missing-csp",
      "moderate",
      NO_HEADER_PAGES.map((p) => ({ ...at(p.path), evidence: { snippet: "content-security-policy: (missing)" } }))
    ),
    group("headers:missing-frame-protection", "moderate", NO_HEADER_PAGES.map((p) => ({ ...at(p.path) }))),
    group(
      "headers:cookie-no-httponly",
      "serious",
      [{ ...at("/qa/"), evidence: { value: "sid", snippet: "Set-Cookie: sid=[redacted]; Path=/" } }],
      1
    ),
    group("headers:missing-nosniff", "minor", NO_HEADER_PAGES.map((p) => ({ ...at(p.path) }))),
    group("headers:missing-referrer-policy", "minor", NO_HEADER_PAGES.map((p) => ({ ...at(p.path) }))),
    group("headers:cookie-no-samesite", "minor", [{ ...at("/qa/"), evidence: { value: "sid", snippet: "Set-Cookie: sid=[redacted]; Path=/" } }], 1),
  ],
  visuals: [
    {
      kind: "table",
      title: "Security headers per page",
      table: {
        columns: HEADER_COLS,
        rows: PAGES.map((p) =>
          p.path === "/qa/secure-headers"
            ? [p.path, "missing", "ok", "ok", "ok", "ok", "B"]
            : [p.path, "missing", "missing", "missing", "missing", "missing", "F"]
        ),
      },
    },
    {
      kind: "table",
      title: "Cookies",
      table: {
        columns: ["Cookie", "Set on", "HttpOnly", "Secure", "SameSite"],
        rows: [
          ["sid", "/qa/", "no", "n/a", "no"],
          ["prefs", "/qa/", "yes", "n/a", "yes"],
        ],
      },
    },
  ],
};

const SECTIONS: ReportSection[] = [discover, extract, smoke, links, formValidation, headers];

// ---------------------------------------------------------------------------------------------
// Derived parts (the same arithmetic build.ts is specified to do)
// ---------------------------------------------------------------------------------------------

function deriveCounts(sections: ReportSection[]): Record<Severity, number> {
  const c = Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<Severity, number>;
  for (const s of sections) for (const g of s.findings) c[g.severity] += g.occurrences;
  return c;
}

function deriveTests(sections: ReportSection[]) {
  const t = { passed: 0, failed: 0, skipped: 0 };
  for (const s of sections) if (s.tests) (["passed", "failed", "skipped"] as const).forEach((k) => (t[k] += s.tests![k]));
  return t;
}

function deriveTopIssues(sections: ReportSection[]): ReportIssue[] {
  const all = sections.flatMap((s) =>
    s.findings.map((g) => {
      const pages = new Set(g.affected.map((a) => a.pageId ?? a.url)).size;
      return { s, g, pages, score: WEIGHT[g.severity] * pages };
    })
  );
  all.sort((a, b) => b.score - a.score || SEVERITIES.indexOf(a.g.severity) - SEVERITIES.indexOf(b.g.severity) || b.g.occurrences - a.g.occurrences);
  return all
    .filter((x) => x.score > 0)
    .slice(0, 10)
    .map((x, i) => ({
      rank: i + 1,
      ruleId: x.g.ruleId,
      actionId: x.s.actionId,
      severity: x.g.severity,
      title: x.g.title,
      plainTitle: x.g.plainTitle,
      whatItMeans: x.g.whatItMeans,
      recommendation: x.g.recommendation,
      pages: x.pages,
      occurrences: x.g.occurrences,
    }));
}

function findingsOnPage(sections: ReportSection[], pageId: string): ReportPageAppendix["findings"] {
  const out: ReportPageAppendix["findings"] = [];
  for (const s of sections)
    for (const g of s.findings)
      for (const a of g.affected)
        if (a.pageId === pageId)
          out.push({ ruleId: g.ruleId, actionId: s.actionId, severity: g.severity, title: g.title, plainTitle: g.plainTitle, ...(a.locator ? { locator: a.locator } : {}) });
  return out;
}

const FORMS: Record<string, ReportPageAppendix["forms"]> = {
  "/qa/signup": [
    {
      id: "#signup",
      method: "post",
      action: `${O}/qa/signup`,
      fields: [
        { label: "Email", name: "email", type: "email", required: true },
        { label: "Password", name: "password", type: "password", required: true },
        { label: "Age", name: "age", type: "number", required: false },
        { label: "Postcode", name: "zip", type: "text", required: false },
        { label: "Nickname", name: "nickname", type: "text", required: false },
      ],
    },
  ],
  "/qa/signup-js": [{ id: "#signup-js", method: "post", action: `${O}/qa/signup-js`, fields: [{ label: "Email", name: "email", type: "email", required: true }] }],
  "/qa/signup-novalidate": [
    {
      id: "#signup-nv",
      method: "post",
      action: `${O}/qa/signup-novalidate`,
      fields: [
        { label: "Email", name: "email", type: "email", required: true },
        { label: "Name", name: "name", type: "text", required: true },
      ],
    },
  ],
  "/qa/account": [{ id: "#delete-account", method: "post", action: `${O}/qa/account/delete`, fields: [] }],
};

function derivePages(sections: ReportSection[]): { rows: ReportPageRow[]; appendix: ReportPageAppendix[] } {
  const rows: ReportPageRow[] = [];
  const appendix: ReportPageAppendix[] = [];
  for (const p of PAGES) {
    const findings = findingsOnPage(sections, p.pageId);
    const forms = FORMS[p.path] ?? [];
    rows.push({ pageId: p.pageId, url: `${O}${p.path}`, title: p.title, status: p.status, depth: p.depth, foundVia: p.foundVia, findings: findings.length, forms: forms.length, screenshot: p.screenshot });
    appendix.push({ pageId: p.pageId, url: `${O}${p.path}`, title: p.title, status: p.status, screenshot: p.screenshot, forms, findings });
  }
  return { rows, appendix };
}

const LIMITS = [
  "Fully automatic mapping misses pages that need real data, multi-step flows with business conditions, and hidden states such as feature flags or time-based content.",
  "Automatically generated tests show what the site does, not what it should do, so their expectations still need human review.",
  "The dangerous-action guard reduces the risk of destructive actions (delete, sign out, pay…) but cannot eliminate it.",
  "Results describe the live site at the time of the run; content, traffic and third-party services can change them.",
  "Automated accessibility checks cover roughly 30–40% of WCAG success criteria; a manual review is still needed.",
  "Security checks are passive (headers and cookies); no attack payloads were sent.",
];

const METHOD_CHECKS = SECTIONS.map((s) => ({ actionId: s.actionId, label: s.label, text: s.method }));

const LOGO_PNG =
  "data:image/png;base64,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";

function buildModel(sections: ReportSection[]): ReportModel {
  const { rows, appendix } = derivePages(sections);
  return {
    version: 1,
    generatedAt: "2026-11-30T14:21:07.000Z",
    toolVersion: "0.3.0",
    run: {
      runId: "2026-11-30T14-12-55-qa-3f9c",
      url: `${O}/qa/`,
      finalOrigin: O,
      host: "127.0.0.1",
      hostLabel: "production",
      status: "completed",
      startedAt: "2026-11-30T14:12:55.000Z",
      finishedAt: "2026-11-30T14:20:58.000Z",
      durationMs: 483_000,
      headless: true,
      settings: { headless: true, maxPages: 20, maxDepth: 3, delayMs: 250, respectRobots: true, includePatterns: ["/qa"], excludePatterns: ["/qa/logout"] },
    },
    safety: {
      attestedAt: "2026-11-30T14:12:41.000Z",
      interactiveMode: "full",
      intrusiveAllowed: false,
      optIns: { formSubmissions: true, intrusive: false },
      confirmedHost: "127.0.0.1",
      productionNotice:
        "Form submissions were run against production at the user's request on 30 Nov 2026. Valid test data (example.com addresses) was submitted to the signup forms; destructive controls were still skipped.",
    },
    actions: [
      { id: "discover", label: "Discover pages", category: "Mapping", status: "succeeded", autoIncluded: false, options: { useSitemap: false } },
      { id: "extract", label: "Extract fields, buttons & actions", category: "Mapping", status: "succeeded", autoIncluded: true, options: {} },
      { id: "smoke", label: "Smoke", category: "Functional", status: "succeeded", autoIncluded: false, options: {} },
      { id: "links", label: "Link checks", category: "Functional", status: "succeeded", autoIncluded: false, options: { checkExternal: true } },
      { id: "form-validation", label: "Form validation", category: "Functional", status: "succeeded", autoIncluded: false, options: { validSubmit: true } },
      { id: "headers", label: "Headers & cookies", category: "Security", status: "succeeded", autoIncluded: false, options: {} },
    ],
    summary: {
      scores: [
        { category: "Functional", score: 58, basis: "100 minus severity-weighted findings per page (critical 25, serious 10, moderate 4, minor 1) from Smoke, Link checks and Form validation, floored at 0." },
        { category: "Security", score: 31, basis: "100 minus severity-weighted header and cookie findings per page (critical 25, serious 10, moderate 4, minor 1), floored at 0." },
        { category: "Robustness", score: null, basis: "No robustness checks (fuzzing, negative paths) were part of this run." },
        { category: "Accessibility", score: null, basis: "No accessibility checks were part of this run." },
        { category: "Performance", score: null, basis: "No performance checks were part of this run." },
      ],
      tests: deriveTests(sections),
      findingCounts: deriveCounts(sections),
      topIssues: deriveTopIssues(sections),
      narrative: {
        source: "ai",
        model: "claude-sonnet-4-5",
        text:
          "The site loads, but several problems would be visible to visitors. Two pages return errors instead of content, three links lead nowhere, and one page runs a script that crashes while loading, so parts of it may not work.\n\n" +
          "The biggest risks are on the security side: no page uses a secure (HTTPS) connection, the session cookie can be read by scripts, and most pages lack basic browser protections. One of the three signup forms accepts empty and invalid entries.\n\n" +
          "Fixing the HTTPS setup, the broken pages and links, and the signup form would resolve the most serious issues.",
      },
    },
    siteMap: {
      pages: PAGES.length,
      sources: { seed: 1, sitemap: 0, link: PAGES.length - 1 },
      robotsFound: false,
      sitemapUrls: 0,
      notCrawled: { "off-origin": 1, dangerous: 1, filtered: 1 },
      dangerousSkipped: [
        { url: `${O}/qa/account/delete`, label: "Delete account", matched: "delete" },
        { url: `${O}/qa/logout`, label: "Sign out", matched: "sign out" },
      ],
      graphImage: "report/site-map.png",
      rows,
    },
    sections,
    pages: appendix,
    methodology: { checks: METHOD_CHECKS, limits: LIMITS },
    branding: {
      clientName: "Acme Outdoor Co.",
      preparedBy: "Web Quality Team, Example Agency",
      intro:
        "This report summarises an automated check of the Acme Outdoor test site carried out on 30 November 2026. It covers whether pages load, whether links and forms work, and how well the site protects visitors.\n\nThe first pages give the overall picture and a prioritised list of fixes; the sections after that explain every issue in detail.",
      logoDataUrl: LOGO_PNG,
    },
  };
}

/** Full-mode run with a production notice, branding and an AI-written narrative. */
export const sampleReport: ReportModel = buildModel(SECTIONS);

/**
 * Read-only run: no branding, template narrative, no site-map image, the headers action failed
 * with an error (stack trace: technical edition only) and links was skipped.
 */
export const sampleReportReadOnly: ReportModel = (() => {
  const sections: ReportSection[] = SECTIONS.map((s) => {
    if (s.actionId === "headers")
      return {
        ...s,
        status: "failed",
        error: "TypeError: Cannot read properties of undefined (reading 'headers')\n    at collect (src/lib/actions/builtin/headers.ts:88:21)",
        metrics: [{ label: "Pages checked", value: 4 }],
        findings: s.findings.slice(0, 1),
        visuals: [],
      };
    if (s.actionId === "links") return { ...s, status: "skipped", skipReason: "it depends on Extract, which was cancelled.", metrics: [], findings: [], visuals: [] };
    if (s.actionId === "form-validation")
      return {
        ...s,
        method: s.method.replace(/ Form submissions were allowed.*$/, " The run was read-only: any request a form tried to send was blocked."),
        metrics: [
          { label: "Mode", value: "read-only", tone: "good" },
          { label: "Forms tested", value: 3 },
          { label: "Forms skipped", value: 1, tone: "warn" },
          { label: "Cases passed", value: "12/16", tone: "bad" },
          { label: "Submissions blocked by the guard", value: 4 },
          { label: "Mutating requests sent", value: 0, tone: "good" },
        ],
        tests: { passed: 12, failed: 4, skipped: 1 },
      };
    return s;
  });
  const m = buildModel(sections);
  return {
    ...m,
    run: { ...m.run, status: "completed_with_errors", runId: "2026-11-30T15-02-10-qa-a71d", durationMs: 291_000, headless: false },
    safety: { ...m.safety, interactiveMode: "read-only", optIns: { formSubmissions: false, intrusive: false }, confirmedHost: null, productionNotice: null },
    actions: m.actions.map((a) =>
      a.id === "headers" ? { ...a, status: "failed", error: "TypeError: Cannot read properties of undefined (reading 'headers')" } : a.id === "links" ? { ...a, status: "skipped", skipReason: "dependency cancelled" } : a
    ),
    summary: {
      ...m.summary,
      scores: m.summary.scores.map((s) => (s.category === "Security" ? { ...s, score: null, basis: "Headers & cookies failed, so no security score could be calculated." } : s)),
      narrative: {
        source: "template",
        text: "Site Explorer mapped 11 pages on 127.0.0.1 and ran 5 checks. 2 pages returned an HTTP error and 1 page threw a script error. The Headers & cookies check failed, so security results are incomplete.",
      },
    },
    siteMap: { ...m.siteMap, graphImage: null, dangerousSkipped: [], notCrawled: {} },
    branding: null,
  };
})();

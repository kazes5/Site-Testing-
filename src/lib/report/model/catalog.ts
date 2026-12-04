// Report-side catalog: the order sections appear in (PLAN.md §2 catalog order), each
// action's category, the plain-language "what this checks" text for its section and the
// longer methodology text. Static on purpose: the report builder must not pull in the action
// implementations (browsers, SDKs). Unknown actions fall back to their run.json label.

export interface ActionCatalogEntry {
  id: string;
  category: string; // ActionDefinition.category
  /** Short, plain-language "what this checks" (section intro, both editions). */
  method: string;
  /** Methodology & limits text: how the check works and what it cannot see. */
  methodology: string;
}

const ENTRIES: ActionCatalogEntry[] = [
  {
    id: "discover",
    category: "Mapping",
    method:
      "Finds the site's pages: reads robots.txt and the XML sitemap, then follows links from the start page in a real browser that runs the site's JavaScript, taking a screenshot of each page.",
    methodology:
      "Pages were found from the start address, the XML sitemap (when enabled) and links on crawled pages, in a headless Chromium browser that runs JavaScript. The crawl stops at the page and depth limits of the run, visits only a few pages per URL pattern (for example /product/:id), never follows links that look like sign-out, delete or payment actions, and can only reach pages that are linked or listed (logged in only when the run used a saved login session).",
  },
  {
    id: "extract",
    category: "Mapping",
    method: "Lists the forms, fields, buttons and links on every mapped page, with their labels and the rules each field declares (required, type, length, range).",
    methodology:
      "The structure of each mapped page (forms, fields with their labels and declared constraints, buttons and links) was read from the rendered page. Field values are never recorded, and hidden fields are only counted.",
  },
  {
    id: "flows",
    category: "Mapping",
    method:
      "Clicks through each mapped page (buttons, tabs, links the crawl did not follow) and records what happens: a new page, a dialog, a changed view, and the requests the page sends.",
    methodology:
      "From every mapped page, visible buttons, tabs and unvisited same-site links were clicked one at a time in a fresh browser page, and the result was classified as a new page, an opened dialog or a changed view. Anything that looked like delete, pay, order or sign out was skipped and is shown on the map as not explored. A request guard blocked every data-changing request on production sites, where forms were mapped but not submitted. Exploration stops at the configured state, action, depth and time limits, so deep or data-dependent states may be missing.",
  },
  {
    id: "smoke",
    category: "Functional",
    method:
      "Checks that every mapped page loads cleanly: no error status, no script errors, no images, scripts or data that fail to load, and no insecure files on secure pages.",
    methodology:
      "While each page was loaded during the crawl, the main response status, browser console errors, uncaught script errors, failed or erroring sub-resources and http resources on https pages were recorded. Each page counts as one test. It reflects a single visit: problems that only appear after interaction, for logged-in users or intermittently may not show up.",
  },
  {
    id: "links",
    category: "Functional",
    method:
      "Follows every link found on the mapped pages and reports links that are broken, go through several redirects, or switch from a secure to an insecure address.",
    methodology:
      "Every link target on the mapped pages was requested once (HEAD, with a GET fallback), following redirects one hop at a time; statuses already seen by the crawl were reused. Links to other websites are only checked when that option is enabled, and sites that refuse automated checks are reported as \"check manually\" rather than broken. Links that look like sign-out or delete actions are never requested.",
  },
  {
    id: "form-validation",
    category: "Functional",
    method:
      "Tries each form with invalid input (empty, required fields left blank, wrong formats, too short or long, out of range) and checks that the form shows an error and sends nothing.",
    methodology:
      "Each distinct form was filled with deliberately invalid values derived from the rules its fields declare, then submitted. A case passes when the browser or the site's own code shows an error and nothing is sent. A request guard aborts any submission that gets through, so invalid data never reaches the server, and forms whose button or address looks like delete, pay or sign out are skipped entirely. Server-side validation and fields without declared rules cannot be tested this way.",
  },
  {
    id: "flow-tests",
    category: "Functional",
    method: "Replays click paths through the site (found automatically or saved by you) and checks that each one still ends on the expected page, dialog or view.",
    methodology:
      "Paths came from the flow map (the shortest route from a mapped page to each dialog, view and click-only page) and from flows saved for this site. Each was replayed step by step in a fresh browser with the same request guard; a path passes when every step works and the expected page or element appears. On production sites, paths that submit a form were not run. Automatic paths describe what the site does today, not what it should do.",
  },
  {
    id: "fuzz",
    category: "Robustness",
    method:
      "Types unusual text into every text field (very long text, emoji, right-to-left and invisible characters, quotes, a harmless HTML marker) and checks for errors, broken layout and input shown back as page code.",
    methodology:
      "Each distinct text field was filled with six kinds of unusual input. Search-style forms (which only read data) were submitted; other forms were only submitted when form submissions were allowed for the run, otherwise only the page's own reaction was checked. Server errors, script errors, the marker appearing as a real page element, and the page becoming wider than the window were reported. Password fields and forms that look like delete, pay or sign out were never touched. Only a harmless marker is used, so this is not a full injection test.",
  },
  {
    id: "negative-paths",
    category: "Robustness",
    method:
      "Checks what happens when visitors do the unexpected mid-flow: press Back, reload, double-click a button, or come back after their login expired.",
    methodology:
      "For each captured path: the browser's Back button (for paths that change page), a reload at the end of the path, a double click on buttons (counting identical data-changing requests the browser tried to send; the request guard blocked them on production sites) and, when the run used a login session, an expired session (cookies cleared, then reloaded: a redirect to the login page or a 401/403 passes, a server error fails). Each scenario ran in a fresh browser.",
  },
  {
    id: "headers",
    category: "Security",
    method:
      "Reads the security settings each page is delivered with (https, HSTS, Content-Security-Policy, framing protection and similar headers) and the safety flags of cookies.",
    methodology:
      "The response headers of every crawled page were compared with widely recommended settings: https, Strict-Transport-Security, Content-Security-Policy (present and not trivially weak), X-Frame-Options or frame-ancestors, X-Content-Type-Options, Referrer-Policy, and the Secure, HttpOnly and SameSite flags of cookies (cookie names only; values are never recorded). This is a passive configuration review, not a penetration test.",
  },
  {
    id: "auth-checks",
    category: "Security",
    method:
      "Opens every page and data address seen while logged in again without logging in, and reports anything that still shows its content to logged-out visitors.",
    methodology:
      "Every page the logged-in crawl loaded, and the data (API) calls those pages and the flow map made, were requested again without the login session, as plain GET requests that do not follow redirects. A redirect, 401 or 403 counts as protected, as does a login form shown in place of the content. A normal answer with content counts as exposed, unless the address also loaded on a short crawl without login from the start page (then it is public by design). Only addresses the run actually saw can be checked, and addresses that look like sign-out or delete actions are never requested.",
  },
  {
    id: "idor",
    category: "Security",
    method:
      "Opens records that belong to one test user (orders, invoices, profiles: anything with an id in the address) with a second test user's login, and reports records the second user can see.",
    methodology:
      "Addresses with a numeric or uuid id that the first login session saw (crawl, flow map and data calls) were requested with that session and then with the second session, as GET requests that do not follow redirects; nothing is changed on the site. A refusal (401, 403, 404 or a redirect) counts as isolated. When the second user received the same content (at least 90% of the same words by default), the address was also requested without login: if it loads the same for anyone it is public, otherwise it is reported as leaked. Different content is reported as inconclusive. Ids are only replayed as seen, never guessed, and the check needs two sessions of different users. It ran only because intrusive tests were confirmed for this run.",
  },
  {
    id: "injection",
    category: "Security",
    method:
      "Sends harmless markers (an inert piece of formatting code and a single quote) in address parameters and search-style form fields, and reports input shown back as page code, database error messages and server errors.",
    methodology:
      "Each distinct address parameter and text field of a GET form received two requests: one with an inert marker tag (no script) and one with the usual value plus a single quote. The marker coming back as live HTML, or turned into a live element by the page's own scripts (checked in a browser with every data-changing request blocked), is reported as unescaped output; known database error messages are reported as SQL errors; other 5xx answers as server errors. POST forms were only tested when form submissions were allowed for the run. Forms that look like delete, pay or sign out and anything on other sites were never sent. These light checks find obvious problems only and do not replace a full penetration test. It ran only because intrusive tests were confirmed for this run.",
  },
  {
    id: "rate-limits",
    category: "Security",
    method:
      "Sends a fixed number of invalid login attempts (made-up user, wrong password) to each login form, and to other forms you selected, and checks whether the site starts refusing them.",
    methodology:
      "Each login form (exactly one password field; sign-up forms are left out) and each selected form received exactly the configured number of POST requests in quick succession, without a login session, with a made-up example.com user and a random wrong password. An attempt counts as throttled on a 429 status, a Retry-After header, a captcha or lockout message that the first answer did not show, or when it is clearly slower than the first attempts (at least three times and two seconds slower). Hidden fields such as anti-forgery tokens are not sent, so some forms may reject every attempt for that reason alone; limits that apply only after more attempts than configured are not seen. It ran only because intrusive tests were confirmed for this run.",
  },
  {
    id: "a11y",
    category: "Non-functional",
    method:
      "Checks every mapped page against automated accessibility rules (WCAG A and AA) and tries to use each page with the keyboard alone.",
    methodology:
      "While each page was loaded during the crawl, the axe-core rule engine checked it against WCAG 2.1 A and AA (AAA when enabled): contrast, labels, names of buttons, links and images, structure and similar rules. A keyboard pass then pressed Tab through the page and recorded which interactive elements received focus, whether the focus was visible, and whether it got stuck. Automated checks cover only part of WCAG; dialogs opened by clicking, and content behind logins not used for the run, were not checked.",
  },
  {
    id: "performance",
    category: "Non-functional",
    method:
      "Measures how fast every mapped page loads: server response time, when the main content appears, whether content jumps, and how much data the page downloads.",
    methodology:
      "While each page was loaded during the crawl, the browser's own timing data was read: time to first byte, DOMContentLoaded and load times, Largest Contentful Paint and Cumulative Layout Shift, bytes transferred and the number of requests. Values were graded against Google's Core Web Vitals thresholds. These are single, unthrottled visits from the testing machine, not measurements from real visitors; responsiveness to clicks (INP) and a full Lighthouse audit were not included.",
  },
  {
    id: "responsive",
    category: "Non-functional",
    method:
      "Opens the pages at phone, tablet and desktop sizes, in more than one browser where available, and checks that they fit the screen and work everywhere.",
    methodology:
      "Up to the configured number of mapped pages were opened at 390×844 (phone), 768×1024 (tablet) and 1366×768 (desktop) in Chromium, and in Firefox and WebKit (Safari's engine) when those browsers were installed on the testing machine. Each page was checked for horizontal scrolling and script errors, and a screenshot was saved. Browser emulation is close to, but not the same as, real phones and tablets; flows behind clicks were not replayed at each size.",
  },
  {
    id: "visual",
    category: "Non-functional",
    method:
      "Compares a screenshot of every page with the same page in an earlier test run, to catch layout or style changes nobody intended.",
    methodology:
      "During the crawl a full-page screenshot was taken of each page (with configured areas such as clocks or carousels masked) and compared pixel by pixel with the same page in the baseline run: the latest earlier run of the same site that included this check, unless a specific run was chosen. Pages that differ by more than the configured share of pixels are reported, with baseline, current and difference images. The first run only records the baseline. Content that changes on every visit and is not masked shows up as a difference.",
  },
  {
    id: "ai-plan",
    category: "Suite",
    method: "Asks an AI model to suggest test cases for each page from its screenshot, buttons, links and forms.",
    methodology:
      "Each page's screenshot and list of interactive elements were sent to an AI model, which proposed test cases per page component. Suggestions describe what the page appears to do, not what it should do, so they were meant to be reviewed by a person before use.",
  },
  {
    id: "review",
    category: "Suite",
    method: "A person reviewed the AI-suggested test cases and chose which ones to keep.",
    methodology: "The run paused until a person approved, edited or excluded the AI-suggested test cases; only approved cases were exported.",
  },
  {
    id: "export-suite",
    category: "Suite",
    method: "Turns the tests from this run into a standalone Playwright test project that can be run again later, for example in a CI pipeline.",
    methodology:
      "Every generated test (and every approved AI case) was compiled into a self-contained Playwright project with the same request guard as the run, so replaying it on a production site cannot send data.",
  },
  {
    id: "run-suite",
    category: "Suite",
    method: "Runs the exported test project with plain Playwright, exactly as a CI pipeline would, to confirm it works outside this tool.",
    methodology:
      "The exported project was run with plain Playwright, outside this tool. Its results repeat the same checks in a fresh browser, so they can differ from the in-app results when the site changed in between or behaves inconsistently.",
  },
];

/** Full PLAN.md §2 catalog order (built and planned), used to order sections. */
export const CATALOG_ORDER = [
  "discover",
  "extract",
  "flows",
  "smoke",
  "links",
  "form-validation",
  "flow-tests",
  "fuzz",
  "negative-paths",
  "a11y",
  "performance",
  "responsive",
  "visual",
  "headers",
  "auth-checks",
  "idor",
  "injection",
  "rate-limits",
  "map-diff",
  "ai-plan",
  "review",
  "export-suite",
  "run-suite",
];

const BY_ID = new Map(ENTRIES.map((e) => [e.id, e]));

export function catalogEntry(id: string): ActionCatalogEntry | undefined {
  return BY_ID.get(id);
}

/** Sort key: catalog position, unknown actions after every known one (stable). */
export function catalogIndex(id: string): number {
  const i = CATALOG_ORDER.indexOf(id);
  return i < 0 ? CATALOG_ORDER.length : i;
}

const PLANNED_CATEGORY: Record<string, string> = {
  flows: "Mapping",
  "flow-tests": "Functional",
  fuzz: "Robustness",
  "negative-paths": "Robustness",
  a11y: "Non-functional",
  performance: "Non-functional",
  responsive: "Non-functional",
  visual: "Non-functional",
  "auth-checks": "Security",
  idor: "Security",
  injection: "Security",
  "rate-limits": "Security",
  "map-diff": "Maintenance",
};

export function actionCategory(id: string): string {
  return BY_ID.get(id)?.category ?? PLANNED_CATEGORY[id] ?? "Other";
}

/** Score category (PLAN.md §11) an action contributes to, or null for mapping/suite actions. */
export function scoreCategory(id: string): string | null {
  if (id === "a11y") return "Accessibility";
  if (id === "performance" || id === "responsive" || id === "visual") return "Performance";
  const c = actionCategory(id);
  if (c === "Functional" || c === "Robustness" || c === "Security") return c;
  return null;
}

export const SCORE_CATEGORIES = ["Functional", "Robustness", "Accessibility", "Performance", "Security"];

/** PLAN.md §6 known limits, printed in every report. */
export const KNOWN_LIMITS = [
  "Fully automatic mapping misses pages that need real data (for example search results or a filled basket), multi-step flows with business conditions, and hidden states such as feature flags or time-based content.",
  "Automatically generated tests describe what the site does, not what it should do, so their expectations still need human review.",
  "The dangerous-action guard (which skips anything that looks like delete, pay, sign out and similar) reduces the risk of destructive actions but cannot eliminate it.",
  "This was a test of the live site at one point in time: content, availability and third-party services can change between visits, so some results may differ on a later run.",
];

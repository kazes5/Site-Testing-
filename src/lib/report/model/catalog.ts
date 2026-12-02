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
      "Pages were found from the start address, the XML sitemap (when enabled) and links on crawled pages, in a headless Chromium browser that runs JavaScript. The crawl stops at the page and depth limits of the run, visits only a few pages per URL pattern (for example /product/:id), never follows links that look like sign-out, delete or payment actions, and can only reach pages that are linked or listed without logging in.",
  },
  {
    id: "extract",
    category: "Mapping",
    method: "Lists the forms, fields, buttons and links on every mapped page, with their labels and the rules each field declares (required, type, length, range).",
    methodology:
      "The structure of each mapped page (forms, fields with their labels and declared constraints, buttons and links) was read from the rendered page. Field values are never recorded, and hidden fields are only counted.",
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
    id: "headers",
    category: "Security",
    method:
      "Reads the security settings each page is delivered with (https, HSTS, Content-Security-Policy, framing protection and similar headers) and the safety flags of cookies.",
    methodology:
      "The response headers of every crawled page were compared with widely recommended settings: https, Strict-Transport-Security, Content-Security-Policy (present and not trivially weak), X-Frame-Options or frame-ancestors, X-Content-Type-Options, Referrer-Policy, and the Secure, HttpOnly and SameSite flags of cookies (cookie names only; values are never recorded). This is a passive configuration review, not a penetration test.",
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

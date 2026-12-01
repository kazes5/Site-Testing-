// Step runtime: the single implementation of every step op (PLAN_V2 §5.3).
//
// This file is used in two places:
//  1. in the app, by the step interpreter (src/lib/steps/interpreter.ts) and the smoke action;
//  2. copied verbatim into every exported suite as `suite/runtime.ts`, where the Playwright
//     fixture drives the same class.
// So what the app reports and what CI runs can never drift apart.
//
// RULES for editing: this file must stay self-contained — no imports except the type-only
// import of the playwright package below (rewritten to @playwright/test in the suite), no
// Node APIs, no path aliases. After editing, regenerate the embedded copy:
//     npx tsx src/lib/suite/runtime/generate.ts
// (tests/unit/suiteRuntime.test.ts fails while the copy is stale).

import type { ConsoleMessage, Page, Request, Response } from "playwright";

// ---------- step shape (structurally identical to src/lib/steps/types.ts) ----------

export type RuntimeStep =
  | { op: "goto"; url: string }
  | { op: "click"; locator: string }
  | { op: "fill"; locator: string; value: string }
  | { op: "select"; locator: string; value: string }
  | { op: "check"; locator: string }
  | { op: "press"; locator: string; key: string }
  | { op: "submit"; locator: string }
  | { op: "back" }
  | { op: "reload" }
  | { op: "clearCookies" }
  | { op: "waitForLoad" }
  | { op: "expectUrl"; template: string }
  | { op: "expectStatus"; max: number }
  | { op: "expectVisible"; locator: string }
  | { op: "expectHidden"; locator: string }
  | { op: "expectText"; locator: string; text: string }
  | { op: "expectNoConsoleErrors" }
  | { op: "expectNoFailedRequests" }
  | { op: "expectInvalid"; locator: string }
  | { op: "expectNoNavigation" }
  | { op: "expectNoRequest"; method: string; urlPattern: string }
  | { op: "screenshot"; name: string };

export const TIMEOUTS = {
  action: 10_000, // click, fill, select…
  expect: 5_000, // polling assertions
  navigation: 30_000,
  settle: 3_000, // wait for network idle after a page load (capped)
  afterInteraction: 250,
  consentBanner: 1_500,
};

const INTERACTION_OPS = new Set(["click", "fill", "select", "check", "press", "submit"]);

/** Tests that interact with the page dismiss cookie banners after each goto; pure checks don't. */
export function needsConsentDismissal(steps: RuntimeStep[]): boolean {
  return steps.some((s) => INTERACTION_OPS.has(s.op));
}

// ---------- human-readable titles ----------

function clip(s: string, n = 60): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
}

export function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    return clip(`${u.pathname}${u.search}`, 80);
  } catch {
    return clip(url, 80);
  }
}

/** 'role=button[name="Send"]' → 'button "Send"', 'internal:label="Email"i' → 'field "Email"'. */
export function describeLocator(locator: string): string {
  const role = locator.match(/^role=([a-z]+)\[name=(?:"((?:[^"\\]|\\.)*)"|'([^']*)')[^\]]*\]$/i);
  if (role) return `${role[1]} "${clip((role[2] ?? role[3] ?? "").replace(/\\(.)/g, "$1"))}"`;
  const label = locator.match(/^internal:label="((?:[^"\\]|\\.)*)"[is]?$/);
  if (label) return `field "${clip(label[1].replace(/\\(.)/g, "$1"))}"`;
  const hasText = locator.match(/:has-text\("((?:[^"\\]|\\.)*)"\)$/);
  if (hasText) return `"${clip(hasText[1].replace(/\\(.)/g, "$1"))}"`;
  return clip(locator, 80);
}

const SECRET_LOCATOR = /pass(word)?|pwd|(^|[^a-z])pw([^a-z]|$)|secret|token|otp|cvv|cvc/i;

export function stepTitle(step: RuntimeStep): string {
  switch (step.op) {
    case "goto":
      return `Open ${shortUrl(step.url)}`;
    case "click":
      return `Click ${describeLocator(step.locator)}`;
    case "fill":
      if (step.value === "") return `Clear ${describeLocator(step.locator)}`;
      return `Fill ${describeLocator(step.locator)} with "${SECRET_LOCATOR.test(step.locator) ? "••••••" : clip(step.value, 40)}"`;
    case "select":
      return `Select "${clip(step.value, 40)}" in ${describeLocator(step.locator)}`;
    case "check":
      return `Check ${describeLocator(step.locator)}`;
    case "press":
      return `Press ${step.key} in ${describeLocator(step.locator)}`;
    case "submit":
      return `Submit with ${describeLocator(step.locator)}`;
    case "back":
      return "Go back";
    case "reload":
      return "Reload the page";
    case "clearCookies":
      return "Clear cookies";
    case "waitForLoad":
      return "Wait for the page to load";
    case "expectUrl":
      return `URL matches ${clip(step.template, 80)}`;
    case "expectStatus":
      return `Page responds with HTTP status ≤ ${step.max}`;
    case "expectVisible":
      return `${describeLocator(step.locator)} is visible`;
    case "expectHidden":
      return `${describeLocator(step.locator)} is hidden`;
    case "expectText":
      return `${describeLocator(step.locator)} contains "${clip(step.text, 40)}"`;
    case "expectNoConsoleErrors":
      return "No console errors or uncaught exceptions";
    case "expectNoFailedRequests":
      return "No failed or 4xx/5xx sub-resource requests";
    case "expectInvalid":
      return `${describeLocator(step.locator)} shows a validation error`;
    case "expectNoNavigation":
      return "Page did not navigate";
    case "expectNoRequest":
      return `No ${step.method.toUpperCase()} request to ${clip(step.urlPattern, 60)}`;
    case "screenshot":
      return `Screenshot "${clip(step.name, 40)}"`;
  }
}

// ---------- URL templates ----------

// Same identifier rules as src/lib/discovery/urlTemplate.ts (checked by a unit test).
const PLACEHOLDER_RULES: [string, RegExp][] = [
  [":id", /^\d+$/],
  [":uuid", /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i],
  [":date", /^\d{4}-\d{2}-\d{2}$/],
  [":hash", /^(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{12,}$/i],
  [":token", /^(?=.*\d)(?=.*[a-z])(?=.*[A-Z])[A-Za-z0-9_-]{20,}$/],
];

function templatePath(template: string): string {
  let p = template;
  if (/^https?:\/\//i.test(p)) {
    try {
      p = new URL(p).pathname;
    } catch {
      /* keep */
    }
  }
  p = p.split(/[?#]/)[0] || "/";
  return p.length > 1 && p.endsWith("/") ? p.slice(0, -1) : p;
}

/**
 * True when the URL's path equals `template` exactly, or matches it as a URL template:
 * ":id", ":uuid", ":date", ":hash", ":token" only match segments of that kind (as produced
 * by urlTemplate()); any other ":name" matches one non-empty segment.
 */
export function matchUrlTemplate(url: string, template: string): boolean {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return false;
  }
  const actual = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  const expected = templatePath(template);
  if (actual === expected) return true;
  const a = actual.split("/");
  const t = expected.split("/");
  if (a.length !== t.length) return false;
  for (let i = 0; i < t.length; i++) {
    const seg = a[i];
    const tpl = t[i];
    if (tpl === seg) continue;
    if (!tpl.startsWith(":") || seg === "") return false;
    const rule = PLACEHOLDER_RULES.find((r) => r[0] === tpl);
    if (rule && !rule[1].test(seg)) return false;
  }
  return true;
}

// ---------- request guard (same decisions as src/lib/safety/requestGuard.ts) ----------

const SAFE_METHODS = ["GET", "HEAD", "OPTIONS"];

export function decideRequest(
  method: string,
  url: string,
  mode: "read-only" | "full",
  origins: string[],
  submitting: boolean
): { allow: boolean; reason?: string } {
  const m = method.toUpperCase();
  if (SAFE_METHODS.indexOf(m) >= 0) return { allow: true };
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return { allow: false, reason: "unparseable URL" };
  }
  const allowed = origins.map((o) => {
    try {
      return new URL(o).origin;
    } catch {
      return o;
    }
  });
  if (allowed.indexOf(origin) < 0) return { allow: false, reason: "off-origin mutating request" };
  if (mode === "read-only") return { allow: false, reason: "read-only mode (production host)" };
  if (!submitting) return { allow: false, reason: "mutating request outside an approved submission" };
  return { allow: true };
}

// ---------- field validation check (runs inside the browser) ----------

/**
 * A field counts as invalid when: its constraint validation fails (!validity.valid), it has
 * aria-invalid="true", or a visible error (aria-errormessage target, role=alert,
 * aria-live=assertive, an element with "error"/"invalid" in its class) with text is
 * associated with it or sits near it (up to 4 ancestors, never beyond its form).
 * Written without nested named functions so it serializes cleanly into the page.
 */
export function isFieldInvalid(el: Element): boolean {
  const field = el as HTMLInputElement;
  if (field.validity && field.validity.valid === false) return true;
  if (el.getAttribute("aria-invalid") === "true") return true;
  const errorish = '[role="alert"], [aria-live="assertive"], [class*="error" i], [class*="invalid" i]';
  const candidates: Element[] = [];
  for (const id of (el.getAttribute("aria-errormessage") || "").split(/\s+/)) {
    const n = id ? document.getElementById(id) : null;
    if (n) candidates.push(n);
  }
  for (const id of (el.getAttribute("aria-describedby") || "").split(/\s+/)) {
    const n = id ? document.getElementById(id) : null;
    if (n && n.matches(errorish)) candidates.push(n);
  }
  let scope = el.parentElement;
  for (let depth = 0; scope && depth < 4; depth++) {
    for (const n of Array.from(scope.querySelectorAll(errorish))) {
      if (n !== el && !n.contains(el)) candidates.push(n);
    }
    if (scope.tagName === "FORM") break;
    scope = scope.parentElement;
  }
  for (const n of candidates) {
    const h = n as HTMLElement;
    if (h.hidden) continue;
    const style = getComputedStyle(h);
    if (style.display === "none" || style.visibility === "hidden") continue;
    const box = h.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) continue;
    if ((h.textContent || "").trim()) return true;
  }
  return false;
}

// ---------- page tracking ----------

export interface TrackedRequest {
  method: string;
  url: string;
  resourceType: string;
}

export interface TrackedFailure extends TrackedRequest {
  status: number | null; // null when the request failed without a response
  error?: string;
}

const MAX_TRACKED = 2000;
const MAX_MESSAGES = 100;

// Errors that are not the page's fault: requests cancelled by a navigation, and requests
// aborted by our own request guard (read-only mode).
function ignoredFailure(errorText: string): boolean {
  return /ERR_ABORTED|ERR_BLOCKED_BY_CLIENT|NS_BINDING_ABORTED|cancelled/i.test(errorText);
}

/**
 * Records, since the last reset (= the last goto): the main document's status, console
 * errors, uncaught page errors, failed or >= 400 sub-resources and every request attempted
 * (including requests the guard then aborted).
 */
export class StepTracker {
  status: number | null = null;
  consoleErrors: string[] = [];
  pageErrors: string[] = [];
  failedRequests: TrackedFailure[] = [];
  requests: TrackedRequest[] = [];
  startUrl = "";

  private page: Page | null = null;
  private readonly onConsole = (msg: ConsoleMessage) => {
    if (msg.type() === "error" && this.consoleErrors.length < MAX_MESSAGES) this.consoleErrors.push(msg.text());
  };
  private readonly onPageError = (err: Error) => {
    if (this.pageErrors.length < MAX_MESSAGES) this.pageErrors.push(err.message || String(err));
  };
  private readonly onRequest = (req: Request) => {
    if (this.requests.length < MAX_TRACKED) this.requests.push({ method: req.method(), url: req.url(), resourceType: req.resourceType() });
  };
  private readonly onResponse = (res: Response) => {
    const req = res.request();
    if (this.isMainDocument(req)) {
      this.status = res.status();
      return;
    }
    if (res.status() >= 400 && this.failedRequests.length < MAX_TRACKED) {
      this.failedRequests.push({ method: req.method(), url: res.url(), resourceType: req.resourceType(), status: res.status() });
    }
  };
  private readonly onRequestFailed = (req: Request) => {
    const error = req.failure()?.errorText ?? "failed";
    if (ignoredFailure(error) || this.isMainDocument(req)) return;
    if (this.failedRequests.length < MAX_TRACKED) {
      this.failedRequests.push({ method: req.method(), url: req.url(), resourceType: req.resourceType(), status: null, error });
    }
  };

  private isMainDocument(req: Request): boolean {
    try {
      return !!this.page && req.isNavigationRequest() && req.frame() === this.page.mainFrame();
    } catch {
      return false; // service-worker requests have no frame
    }
  }

  attach(page: Page): this {
    this.detach();
    this.page = page;
    page.on("console", this.onConsole);
    page.on("pageerror", this.onPageError);
    page.on("request", this.onRequest);
    page.on("response", this.onResponse);
    page.on("requestfailed", this.onRequestFailed);
    return this;
  }

  detach(): void {
    const page = this.page;
    if (!page) return;
    page.off("console", this.onConsole);
    page.off("pageerror", this.onPageError);
    page.off("request", this.onRequest);
    page.off("response", this.onResponse);
    page.off("requestfailed", this.onRequestFailed);
    this.page = null;
  }

  reset(): void {
    this.status = null;
    this.consoleErrors = [];
    this.pageErrors = [];
    this.failedRequests = [];
    this.requests = [];
    this.startUrl = "";
  }
}

// ---------- assertions on what was tracked (shared by live runs and the smoke action) ----------

function withoutHash(url: string): string {
  const i = url.indexOf("#");
  return i >= 0 ? url.slice(0, i) : url;
}

function list(items: string[], max = 3): string {
  const shown = items.slice(0, max).map((s) => `"${clip(s, 120)}"`);
  return shown.join("; ") + (items.length > max ? ` (+${items.length - max} more)` : "");
}

export function describeFailure(f: TrackedFailure): string {
  return `${f.status ?? f.error ?? "failed"} ${f.resourceType} ${clip(f.url, 120)}`;
}

export function assertStatus(t: StepTracker, max: number): void {
  if (t.status === null) throw new Error("No response was received for the main document");
  if (t.status > max) throw new Error(`Main document returned HTTP ${t.status} (expected ≤ ${max})`);
}

export function assertNoConsoleErrors(t: StepTracker): void {
  const all = [...t.pageErrors.map((e) => `Uncaught: ${e}`), ...t.consoleErrors];
  if (all.length) throw new Error(`${all.length} console error(s): ${list(all)}`);
}

export function assertNoFailedRequests(t: StepTracker): void {
  if (t.failedRequests.length) {
    throw new Error(`${t.failedRequests.length} failed request(s): ${list(t.failedRequests.map(describeFailure))}`);
  }
}

export function assertNoNavigation(t: StepTracker, currentUrl: string): void {
  if (t.startUrl && withoutHash(currentUrl) !== withoutHash(t.startUrl)) {
    throw new Error(`The page navigated from ${shortUrl(t.startUrl)} to ${shortUrl(currentUrl)}`);
  }
}

export function assertNoRequest(t: StepTracker, method: string, urlPattern: string): void {
  const m = method.toUpperCase();
  const hit = t.requests.find((r) => (m === "*" || r.method.toUpperCase() === m) && r.url.indexOf(urlPattern) >= 0);
  if (hit) throw new Error(`A ${hit.method} request was sent to ${clip(hit.url, 120)}`);
}

// ---------- consent banners (compact copy of src/lib/cookieBanner.ts) ----------

const CONSENT_REJECT = ["#onetrust-reject-all-handler", "#CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll", "button#didomi-notice-disagree-button", "button[data-testid='uc-deny-all-button']"];
const CONSENT_ACCEPT = ["#onetrust-accept-btn-handler", "#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll", "button#didomi-notice-agree-button", "button[data-testid='uc-accept-all-button']", "#hs-eu-confirmation-button"];
const CONSENT_REJECT_TEXT = /^(reject( all)?|decline( all)?|necessary only|only necessary|only essential|essential only|no,? thanks|deny( all)?|disagree)$/i;
const CONSENT_ACCEPT_TEXT = /^(accept( all)?|allow( all)?|agree|i agree|got it|ok|okay|allow cookies|accept cookies)$/i;

/** Prefers reject/necessary-only over accept-all; returns to the page if a click navigated away. */
export async function dismissConsentBanner(page: Page, waitMs = TIMEOUTS.consentBanner): Promise<boolean> {
  const start = page.url();
  const attempts: [string, () => Promise<void>][] = [
    ["reject", () => page.locator(CONSENT_REJECT.join(", ")).first().click({ timeout: waitMs })],
    ["reject-text", () => page.getByRole("button", { name: CONSENT_REJECT_TEXT }).first().click({ timeout: 300 })],
    ["accept", () => page.locator(CONSENT_ACCEPT.join(", ")).first().click({ timeout: 300 })],
    ["accept-text", () => page.getByRole("button", { name: CONSENT_ACCEPT_TEXT }).first().click({ timeout: 300 })],
  ];
  for (const [, attempt] of attempts) {
    try {
      await attempt();
      await page.waitForTimeout(300);
      if (page.url() !== start) await page.goto(start, { waitUntil: "load", timeout: TIMEOUTS.navigation });
      return true;
    } catch {
      /* try the next option */
    }
  }
  return false;
}

// ---------- the runner ----------

export interface StepRunnerHooks {
  /** Wraps a submit so the request guard lets its same-origin mutating request through (full mode). */
  allowSubmissions?<T>(fn: () => Promise<T>): Promise<T>;
  /** The "screenshot" op: the app saves a file, the exported suite compares with a baseline. */
  screenshot?(page: Page, name: string): Promise<void>;
}

function firstLine(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/\x1b\[[0-9;]*m/g, "").split("\n")[0].trim();
}

async function poll(check: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      if (await check()) return true;
    } catch {
      /* element not there yet */
    }
    if (Date.now() >= deadline) return false;
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** Executes steps on one page. Every failed check throws an Error with a readable message. */
export class StepRunner {
  readonly tracker = new StepTracker();
  /** Dismiss cookie banners after each goto (set for tests that interact with the page). */
  dismissConsentBanners = false;

  constructor(readonly page: Page, private readonly hooks: StepRunnerHooks = {}) {
    this.tracker.attach(page);
  }

  dispose(): void {
    this.tracker.detach();
  }

  private loc(locator: string) {
    return this.page.locator(locator).first();
  }

  private async settle(): Promise<void> {
    await this.page.waitForLoadState("networkidle", { timeout: TIMEOUTS.settle }).catch(() => undefined);
  }

  private async afterInteraction(): Promise<void> {
    await this.page.waitForLoadState("domcontentloaded", { timeout: TIMEOUTS.navigation }).catch(() => undefined);
    await this.page.waitForTimeout(TIMEOUTS.afterInteraction);
  }

  private async act(what: string, fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      throw new Error(`Could not ${what}: ${firstLine(err)}`);
    }
  }

  async run(step: RuntimeStep): Promise<void> {
    const page = this.page;
    const t = this.tracker;
    switch (step.op) {
      case "goto": {
        t.reset();
        let res: Response | null = null;
        await this.act(`open ${shortUrl(step.url)}`, async () => {
          res = await page.goto(step.url, { waitUntil: "load", timeout: TIMEOUTS.navigation });
        });
        if (res) t.status = (res as Response).status();
        await this.settle();
        if (this.dismissConsentBanners) await dismissConsentBanner(page);
        t.startUrl = page.url();
        return;
      }
      case "click":
        await this.act(`click ${describeLocator(step.locator)}`, () => this.loc(step.locator).click({ timeout: TIMEOUTS.action }));
        return this.afterInteraction();
      case "fill":
        return this.act(`fill ${describeLocator(step.locator)}`, () => this.loc(step.locator).fill(step.value, { timeout: TIMEOUTS.action }));
      case "select":
        return this.act(`select "${step.value}" in ${describeLocator(step.locator)}`, () =>
          this.loc(step.locator).selectOption({ label: step.value }, { timeout: TIMEOUTS.action })
        );
      case "check":
        return this.act(`check ${describeLocator(step.locator)}`, () => this.loc(step.locator).check({ timeout: TIMEOUTS.action }));
      case "press":
        await this.act(`press ${step.key}`, () => this.loc(step.locator).press(step.key, { timeout: TIMEOUTS.action }));
        return this.afterInteraction();
      case "submit": {
        const click = () => this.loc(step.locator).click({ timeout: TIMEOUTS.action });
        await this.act(`submit with ${describeLocator(step.locator)}`, () =>
          this.hooks.allowSubmissions ? this.hooks.allowSubmissions(click) : click()
        );
        return this.afterInteraction();
      }
      case "back":
        await this.act("go back", () => page.goBack({ waitUntil: "load", timeout: TIMEOUTS.navigation }));
        return this.settle();
      case "reload":
        await this.act("reload", async () => {
          const res = await page.reload({ waitUntil: "load", timeout: TIMEOUTS.navigation });
          if (res) t.status = res.status();
        });
        return this.settle();
      case "clearCookies":
        return this.act("clear cookies", () => page.context().clearCookies());
      case "waitForLoad":
        await this.act("wait for the page to load", () => page.waitForLoadState("load", { timeout: TIMEOUTS.navigation }));
        return this.settle();
      case "expectUrl":
        if (!(await poll(async () => matchUrlTemplate(page.url(), step.template), TIMEOUTS.expect))) {
          throw new Error(`URL ${shortUrl(page.url())} does not match ${step.template}`);
        }
        return;
      case "expectStatus":
        return assertStatus(t, step.max);
      case "expectVisible":
        return this.act(`find ${describeLocator(step.locator)} visible`, () =>
          this.loc(step.locator).waitFor({ state: "visible", timeout: TIMEOUTS.expect })
        );
      case "expectHidden":
        return this.act(`see ${describeLocator(step.locator)} hidden`, () =>
          this.loc(step.locator).waitFor({ state: "hidden", timeout: TIMEOUTS.expect })
        );
      case "expectText": {
        let last = "";
        const ok = await poll(async () => {
          last = (await this.loc(step.locator).innerText({ timeout: 500 })) ?? "";
          return last.indexOf(step.text) >= 0;
        }, TIMEOUTS.expect);
        if (!ok) throw new Error(`${describeLocator(step.locator)} does not contain "${clip(step.text, 60)}" (found "${clip(last, 80)}")`);
        return;
      }
      case "expectNoConsoleErrors":
        return assertNoConsoleErrors(t);
      case "expectNoFailedRequests":
        return assertNoFailedRequests(t);
      case "expectInvalid": {
        const ok = await poll(() => this.loc(step.locator).evaluate(isFieldInvalid, undefined, { timeout: 1000 }), TIMEOUTS.expect);
        if (!ok) throw new Error(`${describeLocator(step.locator)} shows no validation error (valid, no aria-invalid, no visible error text)`);
        return;
      }
      case "expectNoNavigation":
        return assertNoNavigation(t, page.url());
      case "expectNoRequest":
        return assertNoRequest(t, step.method, step.urlPattern);
      case "screenshot":
        if (this.hooks.screenshot) await this.hooks.screenshot(page, step.name);
        return;
    }
  }
}

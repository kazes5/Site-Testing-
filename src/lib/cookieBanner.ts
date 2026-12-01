import { Page } from "playwright";

// Known consent-management-platform selectors for the minimum-consent option, tried
// first — reject/necessary-only rather than accept-all, per privacy preference.
//
// Quantcast Choice's default first layer is deliberately NOT included here: its
// "secondary" button is "MORE OPTIONS", not a one-click reject — it opens a second-layer
// preference/privacy panel, which is exactly the "wrong page got opened" failure mode this
// module needs to avoid. Falls through to accept-all for Quantcast instead of risking that.
const KNOWN_COOKIE_REJECT_SELECTORS = [
  "#onetrust-reject-all-handler", // OneTrust
  "#CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll", // Cookiebot
  "button#didomi-notice-disagree-button", // Didomi
  "button[data-testid='uc-deny-all-button']", // Usercentrics
];

// Known CMP "accept all" selectors — fallback when no reject/minimal option is offered,
// so a banner never blocks the crawl or a test outright.
const KNOWN_COOKIE_ACCEPT_SELECTORS = [
  "#onetrust-accept-btn-handler", // OneTrust
  "#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll", // Cookiebot
  "button#didomi-notice-agree-button", // Didomi
  ".qc-cmp2-summary-buttons button[mode='primary']", // Quantcast Choice
  "button[data-testid='uc-accept-all-button']", // Usercentrics
  "#hs-eu-confirmation-button", // HubSpot
];

// Generic fallback text patterns, reject/minimal tried before accept-all.
const COOKIE_REJECT_TEXT_PATTERN =
  /^(reject( all)?|decline( all)?|necessary only|only necessary|only essential|essential only|no,? thanks|deny( all)?|do not accept|disagree)$/i;
const COOKIE_ACCEPT_TEXT_PATTERN =
  /^(accept( all)?|allow( all)?|agree|i agree|got it|ok|okay|allow cookies|accept cookies)$/i;

async function tryClickKnownSelector(page: Page, selectors: string[], budgetMs: number): Promise<boolean> {
  try {
    const known = page.locator(selectors.join(", ")).first();
    await known.waitFor({ state: "visible", timeout: budgetMs });
    await known.click({ timeout: 1000 });
    return true;
  } catch {
    return false;
  }
}

async function tryClickByText(page: Page, pattern: RegExp, budgetMs: number): Promise<boolean> {
  try {
    const candidates = page.getByRole("button", { name: pattern });
    await candidates.first().waitFor({ state: "visible", timeout: budgetMs });
    const count = await candidates.count();
    for (let i = 0; i < count; i++) {
      const el = candidates.nth(i);
      if (await el.isVisible().catch(() => false)) {
        await el.click({ timeout: 800 });
        return true;
      }
    }
  } catch {
    /* no matching button */
  }
  return false;
}

// waitMs is the budget for the banner to *appear*. The full 3s wait is needed on a fresh
// browser context (async CMP scripts); once a crawl has passed its first page the consent
// state is already in the context's cookies, so later pages use a short budget instead of
// paying ~5s per page on sites that have no banner at all.
async function attemptDismiss(page: Page, waitMs = 3000): Promise<boolean> {
  const scale = waitMs / 3000;
  if (await tryClickKnownSelector(page, KNOWN_COOKIE_REJECT_SELECTORS, waitMs)) return true;
  if (await tryClickByText(page, COOKIE_REJECT_TEXT_PATTERN, Math.max(50, 1000 * scale))) return true;
  if (await tryClickKnownSelector(page, KNOWN_COOKIE_ACCEPT_SELECTORS, Math.max(50, 500 * scale))) return true;
  if (await tryClickByText(page, COOKIE_ACCEPT_TEXT_PATTERN, Math.max(50, 500 * scale))) return true;
  return false;
}

// A legitimate consent control only ever toggles the banner's own visibility — it never
// navigates the top-level page. If our click landed on the wrong element (a "Privacy
// Policy" link the banner also exposes, or a "more options" button whose site-specific
// behavior we didn't anticipate), the page will have navigated away instead. Detect that
// and recover by returning to the original page and retrying once, rather than leaving the
// crawl/test stranded on an unintended page.
async function recoverFromUnexpectedNavigation(page: Page, originalUrl: string): Promise<void> {
  await page.waitForTimeout(300);
  if (page.url() === originalUrl) return;
  await page.goto(originalUrl, { waitUntil: "domcontentloaded", timeout: 20000 });
  await attemptDismiss(page); // best-effort retry; caller's return value already reflects the first attempt
}

// Consent banners are frequently injected asynchronously (OneTrust's stub script fetches
// the rule set before rendering, often 1-3s after DOMContentLoaded), so we actively wait
// for one to appear rather than polling once — but cap the wait so pages without any
// banner don't stall. Prefers reject/necessary-only over accept-all; falls back to
// accept-all only when no minimal-consent option is offered, so navigation always proceeds.
//
// Used both by the crawler (during explore) and by generated Playwright tests (each test
// run gets a fresh browser context with no stored consent, so every page hits the banner
// again — this must run in both places, not just the crawl).
export async function dismissCookieBanner(page: Page, opts: { waitMs?: number } = {}): Promise<boolean> {
  const originalUrl = page.url();
  const dismissed = await attemptDismiss(page, opts.waitMs);
  if (dismissed) {
    await recoverFromUnexpectedNavigation(page, originalUrl);
  }
  return dismissed;
}

// Record a login session (PLAN.md §7.1): opens a VISIBLE browser at the login URL, the user
// logs in by hand (MFA and SSO work), and the session is saved when they close the window.
// Headless recording makes no sense, so only the save logic (recordSession) is unit-tested.
import { Browser, BrowserContext, chromium, request } from "playwright";
import { prepareContext } from "../browserContext";
import { AuthProfileError, saveProfile, StorageState } from "./store";
import type { AuthProfileMeta } from "./types";

const MAX_RECORD_MS = 15 * 60_000;

/**
 * Keeps an up-to-date snapshot of the context's storageState while the user browses and
 * resolves with the last snapshot once every page is closed or the browser goes away (after
 * a window close, storageState() can no longer be read, hence the snapshots).
 */
export function recordSession(context: BrowserContext, opts: { pollMs?: number; timeoutMs?: number } = {}): Promise<StorageState> {
  const pollMs = opts.pollMs ?? 1000;
  const timeoutMs = opts.timeoutMs ?? MAX_RECORD_MS;
  let last: StorageState = { cookies: [], origins: [] };
  let done = false;

  return new Promise<StorageState>((resolve) => {
    const snapshot = async () => {
      if (done) return;
      try {
        last = (await context.storageState()) as StorageState;
      } catch {
        /* context closing; keep the previous snapshot */
      }
    };
    const finish = async () => {
      if (done) return;
      await snapshot();
      done = true;
      clearInterval(timer);
      clearTimeout(deadline);
      resolve(last);
    };
    const watchPage = (p: import("playwright").Page) => {
      p.on("load", () => void snapshot());
      p.on("close", () => {
        // The user closed a window: if it was the last one, the recording is over.
        if (context.pages().filter((x) => !x.isClosed()).length === 0) void finish();
      });
    };
    context.pages().forEach(watchPage);
    context.on("page", watchPage);
    context.on("close", () => void finish());
    context.browser()?.on("disconnected", () => void finish());
    const timer = setInterval(() => void snapshot(), pollMs);
    const deadline = setTimeout(() => void finish(), timeoutMs);
  });
}

/** POST /api/auth-profiles/record: blocks until the user closes the window. */
export async function recordProfile(
  name: string,
  loginUrl: string,
  opts: { launch?: () => Promise<Browser>; onReady?: (context: BrowserContext) => void | Promise<void> } = {}
): Promise<AuthProfileMeta> {
  let url: URL;
  try {
    url = new URL(loginUrl);
    if (!/^https?:$/.test(url.protocol)) throw new Error();
  } catch {
    throw new AuthProfileError(["loginUrl: must be an http(s) URL"]);
  }
  const browser = await (opts.launch ? opts.launch() : chromium.launch({ headless: false }));
  try {
    const context = await prepareContext(await browser.newContext({ viewport: null }));
    const page = await context.newPage();
    const recorded = recordSession(context);
    await page.goto(url.toString(), { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => undefined);
    await opts.onReady?.(context);
    const state = await recorded;
    if (state.cookies.length === 0 && state.origins.length === 0) {
      throw new AuthProfileError(["No session was recorded: the browser had no cookies or localStorage when it was closed"]);
    }
    return saveProfile(name, state, "recorded");
  } finally {
    await browser.close().catch(() => undefined);
  }
}

/**
 * Optional import/record check: opens `check.url` with the session and reports whether it
 * still looks logged in (no redirect to a URL containing `loggedOutUrlContains`, status < 400).
 */
export async function checkSession(state: StorageState, check: NonNullable<AuthProfileMeta["check"]>): Promise<{ ok: boolean; reason?: string }> {
  const api = await request.newContext({ storageState: state, timeout: 15_000 });
  try {
    const res = await api.get(check.url, { failOnStatusCode: false, maxRedirects: 10 });
    const finalUrl = res.url();
    if (check.loggedOutUrlContains && finalUrl.includes(check.loggedOutUrlContains)) {
      return { ok: false, reason: `the check URL redirected to a logged-out page (${new URL(finalUrl).pathname})` };
    }
    if (res.status() >= 400) return { ok: false, reason: `the check URL returned status ${res.status()}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: `the check URL could not be opened: ${(err instanceof Error ? err.message : String(err)).split("\n")[0]}` };
  } finally {
    await api.dispose();
  }
}

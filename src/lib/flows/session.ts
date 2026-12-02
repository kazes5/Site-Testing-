// A guarded browser session for the interactive Phase 4 actions (flows, flow-tests,
// negative-paths, fuzz): the run's login session, service workers blocked, and a RequestGuard
// in the run's interactive mode on the whole context.
import fs from "fs";
import path from "path";
import type { Browser, BrowserContext, Page } from "playwright";
import type { ActionContext } from "../actions/types";
import { authContextOptions, prepareContext } from "../browserContext";
import { GUARDED_CONTEXT_OPTIONS, RequestGuard } from "../safety/requestGuard";
import type { Sitemap } from "../types";

export function readSitemap(runDir: string): Sitemap | null {
  const file = path.join(runDir, "sitemap.json");
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")) as Sitemap;
  } catch {
    return null;
  }
}

/** Same-origin set for the RequestGuard: the seed origin and its redirect target. */
export function runOrigins(ctx: Pick<ActionContext, "url" | "runDir">): string[] {
  const out = [new URL(ctx.url).origin];
  const sm = readSitemap(ctx.runDir);
  if (sm?.origin) {
    try {
      out.push(new URL(sm.origin).origin);
    } catch {
      /* seed origin only */
    }
  }
  return Array.from(new Set(out));
}

export interface GuardedSession {
  browser: Browser;
  context: BrowserContext;
  requestGuard: RequestGuard;
  newPage(): Promise<Page>;
  close(): Promise<void>;
}

export async function openGuardedSession(ctx: ActionContext): Promise<GuardedSession> {
  const auth = authContextOptions(ctx.settings);
  const requestGuard = new RequestGuard({
    mode: ctx.safety.interactiveMode,
    origins: runOrigins(ctx),
    onBlocked: (info) => ctx.emit({ type: "request_blocked", actionId: ctx.actionId, method: info.method, url: info.url, reason: info.reason ?? "" }),
  });
  const browser = await ctx.launchBrowser();
  try {
    const context = await prepareContext(await browser.newContext({ ...GUARDED_CONTEXT_OPTIONS, ...auth, viewport: { width: 1280, height: 900 } }));
    await requestGuard.install(context);
    return {
      browser,
      context,
      requestGuard,
      newPage: () => context.newPage(),
      close: async () => {
        await context.close().catch(() => undefined);
        await browser.close().catch(() => undefined);
      },
    };
  } catch (err) {
    await browser.close().catch(() => undefined);
    throw err;
  }
}

/** Fresh context with the same login + guard (negative paths clear cookies; that must not leak into other scenarios). */
export async function newGuardedContext(session: GuardedSession, ctx: ActionContext): Promise<BrowserContext> {
  const context = await prepareContext(
    await session.browser.newContext({ ...GUARDED_CONTEXT_OPTIONS, ...authContextOptions(ctx.settings), viewport: { width: 1280, height: 900 } })
  );
  await session.requestGuard.install(context);
  return context;
}

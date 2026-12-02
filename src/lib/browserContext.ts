import type { BrowserContext } from "playwright";
import { readStorageState, type StorageState } from "./auth/store";

/**
 * Prepares a browser context for our page.evaluate() helpers. When the code runs under
 * esbuild-based loaders with keepNames (tsx, used by the CLI), functions sent to the page
 * contain calls to esbuild's `__name` helper, which doesn't exist in the browser — every
 * evaluate would throw "__name is not defined". A no-op shim (passed as a string, so it is
 * never transformed itself) fixes that everywhere.
 */
export async function prepareContext(context: BrowserContext): Promise<BrowserContext> {
  await context.addInitScript({ content: "globalThis.__name = globalThis.__name || function (f) { return f; };" });
  return context;
}

/**
 * Context options for a run's login session (PLAN.md §7): every browser context and request
 * context of a run is created with the auth profile's storageState when
 * `settings.authProfile` is set. Throws when the profile no longer exists, so the action
 * fails clearly instead of silently crawling logged out.
 */
export function authContextOptions(settings: { authProfile?: string | null } | undefined): { storageState?: StorageState } {
  const name = settings?.authProfile;
  if (!name) return {};
  const state = readStorageState(name);
  if (!state) throw new Error(`Login session "${name}" not found (Settings → Login sessions)`);
  return { storageState: state };
}

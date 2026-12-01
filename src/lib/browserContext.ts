import type { BrowserContext } from "playwright";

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

// Headless Chromium for report rendering (image downscaling, PDF printing, the site-map
// snapshot). Every page runs offline: all network requests are aborted, so nothing a
// report contains can make the renderer fetch anything. data: URLs never hit the network.
import { chromium, type Page } from "playwright";

export interface OfflinePageOptions {
  viewport?: { width: number; height: number };
  deviceScaleFactor?: number;
}

/** Launches Chromium, opens one offline page, runs `fn`, always closes the browser. */
export async function withOfflinePage<T>(fn: (page: Page) => Promise<T>, opts: OfflinePageOptions = {}): Promise<T> {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: opts.viewport ?? { width: 1280, height: 900 },
      deviceScaleFactor: opts.deviceScaleFactor ?? 1,
      serviceWorkers: "block",
    });
    await context.route("**/*", (route) => route.abort("blockedbyclient"));
    const page = await context.newPage();
    return await fn(page);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

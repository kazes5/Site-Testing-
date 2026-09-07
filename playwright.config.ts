import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./generated-tests",
  // Drop the default {projectName}-{platform} suffix so testGenerator can promote a
  // crawl screenshot straight to this exact path as the baseline (single project, one
  // machine — no cross-platform snapshot concerns for this local tool).
  snapshotPathTemplate: "{testDir}/{testFileName}-snapshots/{arg}{ext}",
  fullyParallel: false,
  retries: 0,
  reporter: [["json", { outputFile: "data/last-run-results.json" }], ["list"]],
  use: {
    headless: false, // keep generated test runs visible too, consistent with the crawl
    // Must match crawler.ts's context viewport exactly — visual baselines are promoted
    // straight from the crawl screenshot, and any viewport mismatch shows up as a
    // spurious toHaveScreenshot size diff on every single page.
    viewport: { width: 1280, height: 900 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});

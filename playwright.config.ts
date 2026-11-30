import { defineConfig, devices } from "@playwright/test";

// Every run gets its own spec folder, report file and output folder under
// data/runs/<runId>/ — /api/run-tests passes them in through these env vars, so two runs
// can never execute each other's specs or overwrite each other's results.
const testDir = process.env.SE_TEST_DIR || "./generated-tests";
const resultsFile = process.env.SE_RESULTS_FILE || "data/last-run-results.json";
const outputDir = process.env.SE_OUTPUT_DIR || "test-results";

export default defineConfig({
  testDir,
  outputDir,
  // Drop the default {projectName}-{platform} suffix so testGenerator can promote a
  // crawl screenshot straight to this exact path as the baseline (single project, one
  // machine — no cross-platform snapshot concerns for this local tool).
  snapshotPathTemplate: "{testDir}/{testFileName}-snapshots/{arg}{ext}",
  fullyParallel: false,
  retries: 0,
  reporter: [["json", { outputFile: resultsFile }], ["list"]],
  use: {
    // Headless by default; SE_HEADED=1 ("Watch" mode) shows the browser, as v1 always did.
    headless: process.env.SE_HEADED !== "1",
    // Must match crawler.ts's context viewport exactly — visual baselines are promoted
    // straight from the crawl screenshot, and any viewport mismatch shows up as a
    // spurious toHaveScreenshot size diff on every single page.
    viewport: { width: 1280, height: 900 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  // The device preset carries its own 1280x720 viewport, which (as a project-level `use`)
  // overrides the top-level one — so the crawler's viewport is re-applied after it.
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 } } }],
});

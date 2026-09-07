import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./generated-tests",
  fullyParallel: false,
  retries: 0,
  reporter: [["json", { outputFile: "data/last-run-results.json" }], ["list"]],
  use: {
    headless: false, // keep generated test runs visible too, consistent with the crawl
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});

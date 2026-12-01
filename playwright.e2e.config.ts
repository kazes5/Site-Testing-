import fs from "fs";
import os from "os";
import path from "path";
import { defineConfig, devices } from "@playwright/test";

// Phase 2 E2E suite (QA): drives the built app on port 3203 against the fixture site.
// `npm run test:e2e`. Set SE_E2E_SKIP_BUILD=1 to reuse an existing .next build.
//
// The config is evaluated in the runner and in every worker; workers inherit the runner's
// environment, so the temp data dir is created once and shared through SE_E2E_DATA_DIR.
if (!process.env.SE_E2E_DATA_DIR) {
  process.env.SE_E2E_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "se-e2e-"));
}
const PORT = Number(process.env.SE_E2E_PORT || 3203);
const dataDir = process.env.SE_E2E_DATA_DIR;
const build = process.env.SE_E2E_SKIP_BUILD === "1" ? "" : "npx next build && ";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: /.*\.spec\.ts$/,
  outputDir: "test-results/e2e",
  // Starts the fixture site (its URL reaches the tests via SE_E2E_FIXTURE_URL).
  globalSetup: "./tests/e2e/global-setup.ts",
  // One worker: the app runs one run at a time and settings are global, so specs must not race.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 360_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["json", { outputFile: "test-results/e2e/report.json" }]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    headless: true,
    // fail fast on missing markup instead of waiting for the (long) test timeout
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    viewport: { width: 1280, height: 900 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 } } }],
  webServer: {
    command: `${build}npx next start -p ${PORT}`,
    url: `http://127.0.0.1:${PORT}/api/actions`,
    timeout: 600_000,
    reuseExistingServer: false,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      SE_DATA_DIR: dataDir,
      // ai-plan must be unavailable in E2E (no keys): the picker greys it out.
      ANTHROPIC_API_KEY: "",
      OPENROUTER_API_KEY: "",
    },
  },
});

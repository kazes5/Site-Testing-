import fs from "fs";
import path from "path";
import type { FullConfig } from "@playwright/test";
import { startFixtureSite } from "../fixtures/site";

/**
 * Starts the fixture site for the whole E2E run. Workers inherit the runner's environment,
 * so the URL reaches the specs through SE_E2E_FIXTURE_URL; it is also written to
 * test-results/e2e-env.json for debugging. Returns the teardown.
 */
export default async function globalSetup(_config: FullConfig) {
  const site = await startFixtureSite();
  process.env.SE_E2E_FIXTURE_URL = site.url;
  const out = path.join(__dirname, "..", "..", "test-results");
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(
    path.join(out, "e2e-env.json"),
    JSON.stringify({ fixtureUrl: site.url, dataDir: process.env.SE_E2E_DATA_DIR, startedAt: new Date().toISOString() }, null, 2)
  );
  return async () => {
    // Every E2E run on the fixture is read-only by default: nothing may have been written to it
    // except by the explicit demo-mode scenarios (none in the E2E suite).
    if (site.mutations.length) console.warn(`[e2e] fixture received mutating requests: ${site.mutations.join(", ")}`);
    if (site.dangerousHits.length) console.warn(`[e2e] fixture dangerous hits: ${site.dangerousHits.join(", ")}`);
    await site.close();
  };
}

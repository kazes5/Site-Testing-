import path from "path";
import { defineConfig } from "vitest/config";

// Phase 2 acceptance suite (QA): drives real runs through RunManager on the fixture site.
// Slow (real Chromium crawls), so it is separate from the unit suite: `npm run test:acceptance`.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    include: ["tests/acceptance/**/*.test.ts"],
    environment: "node",
    pool: "forks",
    // Each file starts its own fixture site and RunManager with its own SE_DATA_DIR; a few
    // files in parallel keeps the wall time down without starving Chromium.
    poolOptions: { forks: { maxForks: 4, minForks: 1 } },
    testTimeout: 300_000,
    hookTimeout: 600_000,
    teardownTimeout: 60_000,
    reporters: ["default"],
  },
});

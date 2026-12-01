import fs from "fs";
import http from "http";
import path from "path";
import type { AddressInfo } from "net";
import type { FullConfig } from "@playwright/test";
import { startFixtureSite } from "../fixtures/site";

/**
 * Starts the fixture site for the whole E2E run, plus a tiny control endpoint so specs (which
 * run in worker processes) can read and trim the fixture's safety counters:
 *   GET  <control>/counters               → { mutations, dangerousHits }
 *   POST <control>/truncate?m=<n>&d=<n>   → drops entries after the first n (full-mode tests only)
 * Workers inherit the runner's environment, so both URLs reach the specs through
 * SE_E2E_FIXTURE_URL / SE_E2E_CONTROL_URL (also written to test-results/e2e-env.json).
 *
 * The teardown FAILS the run if the fixture recorded any mutating request or dangerous hit that
 * no test explicitly accepted (full-mode tests opt in and truncate what they caused).
 */
export default async function globalSetup(_config: FullConfig) {
  const site = await startFixtureSite();
  const control = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    res.setHeader("content-type", "application/json");
    if (req.method === "GET" && u.pathname === "/counters") {
      res.end(JSON.stringify({ mutations: site.mutations, dangerousHits: site.dangerousHits }));
      return;
    }
    if (req.method === "POST" && u.pathname === "/truncate") {
      const m = Number(u.searchParams.get("m") ?? site.mutations.length);
      const d = Number(u.searchParams.get("d") ?? site.dangerousHits.length);
      const removed = { mutations: site.mutations.splice(m), dangerousHits: site.dangerousHits.splice(d) };
      res.end(JSON.stringify(removed));
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>((r) => control.listen(0, "127.0.0.1", () => r()));
  const controlUrl = `http://127.0.0.1:${(control.address() as AddressInfo).port}`;

  process.env.SE_E2E_FIXTURE_URL = site.url;
  process.env.SE_E2E_CONTROL_URL = controlUrl;
  const out = path.join(__dirname, "..", "..", "test-results");
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(
    path.join(out, "e2e-env.json"),
    JSON.stringify({ fixtureUrl: site.url, controlUrl, dataDir: process.env.SE_E2E_DATA_DIR, startedAt: new Date().toISOString() }, null, 2)
  );

  return async () => {
    const mutations = [...site.mutations];
    const dangerous = [...site.dangerousHits];
    await new Promise<void>((r) => control.close(() => r()));
    await site.close();
    const problems: string[] = [];
    if (mutations.length) problems.push(`mutating requests reached the fixture: ${mutations.join(", ")}`);
    if (dangerous.length) problems.push(`dangerous URLs were requested: ${dangerous.join(", ")}`);
    if (problems.length) throw new Error(`[e2e safety] ${problems.join("; ")}`);
  };
}

import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import { promisify } from "util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixtureSite, FixtureSite } from "../fixtures/site";
import { useTempDataDir } from "./helpers";

const run = promisify(execFile);
let site: FixtureSite;
let dataDir = "";

beforeAll(async () => {
  site = await startFixtureSite();
  dataDir = useTempDataDir();
});
afterAll(() => site?.close());

const cli = (args: string[]) =>
  run("npx", ["tsx", "scripts/map.ts", ...args], { cwd: process.cwd(), env: { ...process.env, SE_DATA_DIR: dataDir }, timeout: 90_000 }).then(
    (r) => ({ code: 0, ...r }),
    (e) => ({ code: e.code as number, stdout: e.stdout as string, stderr: e.stderr as string })
  );

describe("npm run map (CLI under tsx)", () => {
  it("refuses to run without the permission flag", async () => {
    const r = await cli([site.url]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--i-have-permission");
  });

  // Also guards the esbuild keepNames `__name` problem: under tsx, page.evaluate helpers
  // would throw in the browser without the context shim, and no page would be mapped.
  it("maps the fixture site and prints the map", async () => {
    const r = await cli([site.url, "--i-have-permission", "--max-pages", "4", "--format", "dot"]);
    expect(r.code).toBe(0);
    expect(r.stderr).toContain("Status: completed");
    expect(r.stderr).toMatch(/Pages mapped: 4/);
    expect(r.stdout.startsWith("digraph site {")).toBe(true);
    const runs = fs.readdirSync(path.join(dataDir, "runs"));
    expect(runs).toHaveLength(1);
    expect(fs.existsSync(path.join(dataDir, "runs", runs[0], "graph.json"))).toBe(true);
  }, 90_000);

  it("fails with exit code 1 when the start page can't be loaded", async () => {
    const r = await cli(["http://127.0.0.1:9/", "--i-have-permission", "--quiet"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("The start page could not be loaded");
  }, 90_000);
});

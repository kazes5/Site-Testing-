import fs from "fs";
import http from "http";
import path from "path";
import type { AddressInfo } from "net";
import { request } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRegistry } from "@/lib/runs";
import { RunManager } from "@/lib/runs/runManager";
import { readRunState } from "@/lib/runs/runStore";
import type { LinksData } from "@/lib/actions/results";
import type { Finding } from "@/lib/actions/types";
import { checkUrl, hasHttpsDowngrade, isFragmentOnly, normalizeLink, runPool } from "@/lib/checks/links";
import { startFixtureSite, FixtureSite } from "../fixtures/site";
import { useTempDataDir } from "./helpers";

interface Result {
  data: LinksData;
  findings: Finding[];
}

async function runLinks(site: FixtureSite, options?: Record<string, unknown>) {
  const manager = new RunManager({ registry: createRegistry() });
  const state = manager.createRun({
    url: `${site.url}qa/`,
    actions: [{ id: "discover", options: { useSitemap: false } }, { id: "links", ...(options ? { options } : {}) }],
    settings: { maxPages: 30, maxDepth: 2 },
    attestation: true,
  });
  await manager.idle();
  const file = path.join(process.env.SE_DATA_DIR!, "runs", state.runId, "actions", "links", "result.json");
  return {
    state: readRunState(state.runId)!,
    result: JSON.parse(fs.readFileSync(file, "utf-8")) as Result,
    events: manager.eventLog(state.runId).readSince(0),
  };
}

describe("links on the fixture /qa/ section (checkExternal: true)", () => {
  let site: FixtureSite;
  let run: Awaited<ReturnType<typeof runLinks>>;
  const link = (p: string) => run.result.data.links.find((l) => l.url === new URL(p, site.url).toString())!;

  beforeAll(async () => {
    site = await startFixtureSite();
    useTempDataDir();
    run = await runLinks(site, { checkExternal: true, timeoutMs: 3000 });
  }, 120_000);
  afterAll(() => site?.close());

  it("depends on discover + extract and succeeds", () => {
    expect(run.state.actions.map((a) => [a.id, a.status])).toEqual([
      ["discover", "succeeded"],
      ["extract", "succeeded"],
      ["links", "succeeded"],
    ]);
  });

  it("reports broken internal links from the crawl with the pages they are on", () => {
    expect(link("/qa/missing")).toMatchObject({ status: 404, ok: false, external: false, checkedWith: "crawl", foundOn: ["qa-broken-links"] });
    expect(link("/qa/server-error")).toMatchObject({ status: 500, ok: false, checkedWith: "crawl" });
    const f = run.result.findings.filter((x) => x.ruleId === "links:broken" && !x.title.includes("external"));
    expect(f.map((x) => x.url).sort()).toEqual([new URL("/qa/missing", site.url).toString(), new URL("/qa/server-error", site.url).toString()]);
    expect(f.every((x) => x.severity === "serious" && x.occurrences === 1 && x.pageId === "qa-broken-links")).toBe(true);
    expect(f[0].evidence?.snippet).toMatch(/^Found on: http:\/\/127\.0\.0\.1:\d+\/qa\/broken-links$/);
  });

  it("records the full redirect chain and flags chains longer than one hop", () => {
    const old = link("/qa/old");
    expect(old.redirectChain).toEqual([new URL("/qa/old", site.url).toString(), new URL("/qa/older", site.url).toString()]);
    expect(old.finalUrl).toBe(new URL("/qa/target", site.url).toString());
    expect(old).toMatchObject({ status: 200, ok: true, checkedWith: "HEAD" });
    const f = run.result.findings.find((x) => x.ruleId === "links:redirect-chain")!;
    expect(f).toMatchObject({ severity: "minor", url: old.url, occurrences: 1 });
    expect(run.result.findings.filter((x) => x.ruleId === "links:redirect-chain")).toHaveLength(1);
    expect(run.result.data.redirects).toBe(1);
  });

  it("checks external links when asked and reports unreachable ones as moderate", () => {
    const dead = run.result.data.links.find((l) => l.url === "http://127.0.0.1:1/dead")!;
    expect(dead).toMatchObject({ external: true, status: null, ok: false });
    expect(dead.error).toBeTruthy();
    expect(run.result.findings.find((x) => x.url === "http://127.0.0.1:1/dead")).toMatchObject({ ruleId: "links:broken", severity: "moderate" });
  });

  it("ignores mailto: and fragment links, and keeps working links ok", () => {
    expect(run.result.data.links.some((l) => l.url.startsWith("mailto:") || l.url.includes("#"))).toBe(false);
    expect(link("/qa/target")).toMatchObject({ status: 200, ok: true, checkedWith: "crawl" });
    expect(run.result.data.broken).toBe(3);
    expect(run.result.findings.filter((x) => x.ruleId === "links:https-downgrade")).toEqual([]);
  });

  it("never requests a dangerous URL itself and reports progress", () => {
    expect(site.requests.filter((r) => r.endsWith("/qa/logout") && !r.startsWith("GET"))).toEqual([]);
    // At most the crawl's own visit (a crawler bug the lead is fixing; afterwards there is none).
    expect(site.requests.filter((r) => r === "GET /qa/logout").length).toBeLessThanOrEqual(1);
    // Before the crawler fix the page was crawled ("crawl"); afterwards it is not crawled and
    // links refuses to request it ("skipped", dangerous). Never HEAD/GET by links itself.
    const logout = link("/qa/logout");
    expect(["crawl", "skipped"]).toContain(logout.checkedWith);
    if (logout.checkedWith === "skipped") expect(logout.error).toMatch(/dangerous-action list/);
    expect(run.result.findings.some((f) => f.url === logout.url)).toBe(false);
    expect(run.events.some((e) => e.type === "action_progress" && e.actionId === "links")).toBe(true);
    expect(site.mutations).toEqual([]);
  });
});

describe("links with default options", () => {
  let site: FixtureSite;
  let run: Awaited<ReturnType<typeof runLinks>>;

  beforeAll(async () => {
    site = await startFixtureSite();
    useTempDataDir();
    run = await runLinks(site);
  }, 120_000);
  afterAll(() => site?.close());

  it("skips external links and does not report them", () => {
    expect(run.result.data.checkExternal).toBe(false);
    expect(run.result.data.links.find((l) => l.url === "http://127.0.0.1:1/dead")).toMatchObject({ checkedWith: "skipped", ok: true, status: null });
    expect(run.result.findings.some((f) => f.url?.includes(":1/dead"))).toBe(false);
    expect(run.result.data.broken).toBe(2);
  });
});

describe("link check helpers", () => {
  let server: http.Server;
  let base = "";
  const hits: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      hits.push(`${req.method} ${req.url}`);
      if (req.url === "/no-head" && req.method === "HEAD") {
        res.statusCode = 405;
        return res.end();
      }
      if (req.url === "/to-http") {
        res.statusCode = 301;
        res.setHeader("location", "/final");
        return res.end();
      }
      if (req.url === "/slow") {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        setTimeout(() => {
          inFlight--;
          res.end("ok");
        }, 50);
        return;
      }
      res.end("ok");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server?.close());

  it("falls back to GET when HEAD is refused", async () => {
    const api = await request.newContext();
    try {
      const r = await checkUrl(api, `${base}/no-head`, 3000);
      expect(r).toMatchObject({ status: 200, method: "GET", redirectChain: [] });
      expect(hits).toEqual(expect.arrayContaining(["HEAD /no-head", "GET /no-head"]));
    } finally {
      await api.dispose();
    }
  });

  it("follows redirects by hand", async () => {
    const api = await request.newContext();
    try {
      const r = await checkUrl(api, `${base}/to-http`, 3000);
      expect(r).toMatchObject({ status: 200, redirectChain: [`${base}/to-http`], finalUrl: `${base}/final` });
    } finally {
      await api.dispose();
    }
  });

  it("detects https → http downgrades", () => {
    expect(hasHttpsDowngrade("https://a.test/x", ["https://a.test/x"], "http://a.test/y")).toBe(true);
    expect(hasHttpsDowngrade("http://a.test/x", ["http://a.test/x"], "https://a.test/y")).toBe(false);
    expect(hasHttpsDowngrade("https://a.test/x", [], "https://a.test/x")).toBe(false);
  });

  it("normalises like the crawler and recognises fragment-only links", () => {
    expect(normalizeLink("/a/#x", "http://h.test/p")).toBe("http://h.test/a");
    expect(normalizeLink("mailto:x@example.com")).toBeNull();
    expect(normalizeLink("javascript:void(0)", "http://h.test/")).toBeNull();
    expect(isFragmentOnly("http://h.test/p#top", "http://h.test/p")).toBe(true);
    expect(isFragmentOnly("http://h.test/q#top", "http://h.test/p")).toBe(false);
  });

  it("runs at most one request per exclusive key at a time", async () => {
    maxInFlight = 0;
    const items = Array.from({ length: 6 }, (_, i) => i);
    const api = await request.newContext();
    try {
      await runPool(items, { concurrency: 5, exclusiveKey: () => "one-host" }, async () => {
        await api.get(`${base}/slow`);
      });
      expect(maxInFlight).toBe(1);
      maxInFlight = 0;
      await runPool(items, { concurrency: 3, exclusiveKey: () => null }, async () => {
        await api.get(`${base}/slow`);
      });
      expect(maxInFlight).toBe(3);
    } finally {
      await api.dispose();
    }
  });
});

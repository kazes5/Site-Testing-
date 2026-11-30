import fs from "fs";
import http from "http";
import path from "path";
import type { AddressInfo } from "net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crawlSite } from "@/lib/crawler";
import { useTempDataDir } from "./helpers";

let server: http.Server;
let baseUrl = "";
const pages: Record<string, string> = {
  "/": '<title>Home</title><a href="/a">A</a> <a href="/b">B</a>',
  "/a": '<title>A</title><a href="/">Home</a> <a href="/c">C</a>',
  "/b": "<title>B</title><button>Hello</button>",
  "/c": "<title>C</title>",
};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const body = pages[req.url ?? ""];
    res.statusCode = body ? 200 : 404;
    res.setHeader("content-type", "text/html");
    res.end(`<html><body>${body ?? "not found"}</body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

afterAll(() => server?.close());

describe("crawler (headless) with page collectors", () => {
  it("calls collector hooks for every captured page and writes the sitemap", async () => {
    const runDir = path.join(useTempDataDir(), "runs", "run-test");
    const calls: string[] = [];
    const sitemap = await crawlSite(
      {
        seedUrl: baseUrl,
        maxPages: 10,
        maxDepth: 3,
        runDir,
        collectors: [
          {
            beforeNavigate: async (_p, ctx) => void calls.push(`before ${ctx.pageId}`),
            afterLoad: async (page, ctx) => void calls.push(`after ${ctx.pageId} ${await page.title()}`),
            finalize: () => null,
          },
        ],
      },
      () => {}
    );
    expect(sitemap.pages.map((p) => p.title)).toEqual(["Home", "A", "B", "C"]);
    expect(calls).toContain("before home");
    expect(calls).toContain("after b B");
    expect(calls.filter((c) => c.startsWith("after"))).toHaveLength(4);
    expect(fs.existsSync(path.join(runDir, "sitemap.json"))).toBe(true);
  });

  it("stops between pages when the run is cancelled", async () => {
    const runDir = path.join(useTempDataDir(), "runs", "run-test");
    const controller = new AbortController();
    const sitemap = await crawlSite({ seedUrl: baseUrl, maxPages: 10, maxDepth: 3, runDir, signal: controller.signal }, (e) => {
      if (e.type === "page_captured") controller.abort();
    });
    expect(sitemap.pages).toHaveLength(1);
  });
});

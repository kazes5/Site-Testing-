// Integration: a Starter-tests run on the fixture /qa/ section (real buildReport and the real
// template), then every format of both editions through the report API route handlers.
import fs from "fs";
import path from "path";
import { NextRequest } from "next/server";
import { chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActionResultResponse, TestActionData } from "@/lib/actions/results";
import { buildReportAfterRun, createRegistry, getRunManager } from "@/lib/runs";
import { RunManager } from "@/lib/runs/runManager";
import type { ReportModel } from "@/lib/report/types";
import { GET } from "@/app/api/runs/[runId]/report/route";
import { startFixtureSite, FixtureSite } from "../fixtures/site";
import { useTempDataDir } from "./helpers";
import { parseCsv, pdfPageCount } from "./reportRenderSample";

const ENV_KEYS = ["ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "SE_REPORT_AI"];
const savedEnv: Record<string, string | undefined> = {};
let site: FixtureSite;
let runId = "";
let runDir = "";
let results: ActionResultResponse[] = [];

const get = async (query: string) => {
  const res = await GET(new NextRequest(`http://localhost/api/runs/${runId}/report?${query}`), { params: { runId } });
  return { res, body: Buffer.from(await res.arrayBuffer()) };
};

beforeAll(async () => {
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k]; // never call an LLM from tests
  }
  site = await startFixtureSite();
  useTempDataDir();
  const manager: RunManager = new RunManager({ registry: createRegistry(), onRunFinished: (s) => buildReportAfterRun(s, manager) });
  const created = manager.createRun({
    url: `${site.url}qa/`,
    actions: [{ id: "discover", options: { useSitemap: false } }, { id: "smoke" }, { id: "links" }, { id: "form-validation" }, { id: "headers" }],
    settings: { maxPages: 30, maxDepth: 2 },
    attestation: true,
  });
  runId = created.runId;
  runDir = path.join(process.env.SE_DATA_DIR!, "runs", runId);
  await manager.idle();
  getRunManager(); // the routes' manager, created once the run has finished
  results = fs
    .readdirSync(path.join(runDir, "actions"))
    .map((id) => path.join(runDir, "actions", id, "result.json"))
    .filter((f) => fs.existsSync(f))
    .map((f) => JSON.parse(fs.readFileSync(f, "utf-8")));
}, 240_000);

afterAll(() => {
  site?.close();
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe("report API on a real Starter run", () => {
  it("serves the model built after the run, with the site-map image", async () => {
    const { res, body } = await get("format=json");
    expect(res.status).toBe(200);
    const model = JSON.parse(body.toString()) as ReportModel;
    expect(model.run.runId).toBe(runId);
    expect(model.siteMap.graphImage).toBe("report/site-map.png");
    expect(fs.existsSync(path.join(runDir, "report", "site-map.png"))).toBe(true);
  });

  it("renders both editions as self-contained HTML; the client edition has no technical identifiers", async () => {
    const ruleIds = Array.from(new Set(results.flatMap((r) => r.findings.map((f) => f.ruleId))));
    expect(ruleIds.length).toBeGreaterThan(5);
    const client = (await get("format=html&edition=client")).body.toString();
    const technical = (await get("format=html&edition=technical")).body.toString();
    for (const html of [client, technical]) {
      expect(html).toMatch(/<main>\s*<article class="report-doc"/);
      expect(html).toMatch(/<img\b[^>]*src="data:image\/png;base64,/); // site map embedded
      expect(html).not.toContain("abc123"); // the fixture's session cookie value
      for (const m of html.matchAll(/\b(src|srcset)="([^"]*)"/g)) expect(m[2]).toMatch(/^data:/);
    }
    for (const id of ruleIds) expect(client).not.toContain(id);
    expect(ruleIds.some((id) => technical.includes(id))).toBe(true);
    expect(client).not.toMatch(/\brole=[a-z]+\[name=/i);

    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const requests: string[] = [];
      page.on("request", (r) => {
        if (!r.url().startsWith("data:")) requests.push(r.url());
      });
      await page.setContent(technical.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, ""), { waitUntil: "load" });
      expect(requests).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 120_000);

  it("prints multi-page PDFs for both editions", async () => {
    for (const edition of ["client", "technical"]) {
      const { res, body } = await get(`format=pdf&edition=${edition}`);
      expect(res.headers.get("content-type")).toBe("application/pdf");
      expect(body.subarray(0, 5).toString()).toBe("%PDF-");
      expect(pdfPageCount(body)).toBeGreaterThan(1);
      expect(body.toString("latin1")).toContain("127.0.0.1 site report");
    }
  }, 120_000);

  it("exports one CSV row per finding and per test record", async () => {
    const findings = parseCsv((await get("format=csv-findings")).body.toString());
    expect(findings.length - 1).toBe(results.reduce((n, r) => n + r.findings.length, 0));
    const tests = parseCsv((await get("format=csv-tests")).body.toString());
    const records = results.reduce((n, r) => n + ((r.data as Partial<TestActionData> | null)?.records?.length ?? 0), 0);
    expect(records).toBeGreaterThan(0);
    expect(tests.length - 1).toBe(records);
    for (const csv of [findings, tests]) for (const row of csv) for (const c of row) if (!/^-?\d+(\.\d+)?$/.test(c)) expect(c).not.toMatch(/^[=+\-@\t\r]/);
  });
});

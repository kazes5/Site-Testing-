// Report API route handlers, called directly with NextRequest against a temp SE_DATA_DIR.
// The model builder (dev A) is stubbed: it returns the sample model, with branding.json.
import fs from "fs";
import path from "path";
import React from "react";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReportModel } from "@/lib/report/types";
import { getRunManager } from "@/lib/runs";
import { GET, POST } from "@/app/api/runs/[runId]/report/route";
import { GET as getBranding, PUT as putBranding } from "@/app/api/runs/[runId]/report/branding/route";
import { makePng, parseCsv, pdfPageCount, sampleFindings, sampleModel, sampleRecords, writeRunFolder } from "./reportRenderSample";
import { useTempDataDir } from "./helpers";

(globalThis as unknown as { React: typeof React }).React = React;

const builder = vi.hoisted(() => ({ calls: 0, fail: false }));
vi.mock("@/lib/report/build", () => ({
  buildReport: async (runDir: string): Promise<ReportModel> => {
    builder.calls++;
    if (builder.fail) throw new Error("builder exploded");
    const runId = path.basename(runDir);
    const model = sampleModel({ runId, pages: 3 });
    model.generatedAt = new Date(Date.UTC(2026, 11, 1, 10, 0, builder.calls)).toISOString();
    const file = path.join(runDir, "report", "branding.json");
    model.branding = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf-8")) : null;
    return model;
  },
}));

const DONE = "run-1700000000000-done";
const RUNNING = "run-1700000000000-running";
const UNKNOWN = "run-1700000000000-nope";
let data = "";

const url = (runId: string, query = "", sub = "") => `http://localhost/api/runs/${runId}/report${sub}${query ? `?${query}` : ""}`;
const get = (runId: string, query = "", headers: Record<string, string> = {}) => GET(new NextRequest(url(runId, query), { headers }), { params: { runId } });
const post = (runId: string) => POST(new NextRequest(url(runId), { method: "POST" }), { params: { runId } });
const getB = (runId: string) => getBranding(new NextRequest(url(runId, "", "/branding")), { params: { runId } });
const putB = (runId: string, body: unknown) =>
  putBranding(new NextRequest(url(runId, "", "/branding"), { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json" } }), {
    params: { runId },
  });
const bytes = async (res: Response) => Buffer.from(await res.arrayBuffer());
const reportFile = (name: string) => path.join(data, "runs", DONE, "report", name);
const events = (runId: string) =>
  fs
    .readFileSync(path.join(data, "runs", runId, "events.ndjson"), "utf-8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));

beforeAll(() => {
  data = useTempDataDir();
  getRunManager(); // created first, so it doesn't mark the fixture "running" run as interrupted
  writeRunFolder(data, DONE, { pages: 3 });
  writeRunFolder(data, RUNNING, { status: "running" });
});
afterAll(() => fs.rmSync(data, { recursive: true, force: true }));
beforeEach(() => {
  builder.fail = false;
});

describe("GET /api/runs/<id>/report", () => {
  it("rejects bad ids (400) and unknown runs (404)", async () => {
    expect((await get("../etc")).status).toBe(400);
    expect((await get(UNKNOWN)).status).toBe(404);
    expect((await post(UNKNOWN)).status).toBe(404);
  });

  it("returns 409 while the run is not finished", async () => {
    const res = await get(RUNNING, "format=html");
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/running/);
    expect((await post(RUNNING)).status).toBe(409);
    expect(fs.existsSync(path.join(data, "runs", RUNNING, "report", "report.json"))).toBe(false);
  });

  it("builds report.json when it is missing and serves it as JSON", async () => {
    const before = builder.calls;
    const res = await get(DONE);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    const model = (await res.json()) as ReportModel;
    expect(model.run.runId).toBe(DONE);
    expect(builder.calls).toBe(before + 1);
    expect(fs.existsSync(reportFile("report.json"))).toBe(true);
    expect(fs.existsSync(reportFile("site-map.png"))).toBe(true); // generateReport renders the graph image
    await get(DONE, "format=json");
    expect(builder.calls).toBe(before + 1); // not rebuilt
  }, 60_000);

  it("validates format and edition", async () => {
    expect((await get(DONE, "format=xml")).status).toBe(400);
    expect((await get(DONE, "format=html&edition=internal")).status).toBe(400);
    expect((await get(DONE, "format=csv&download=yes")).status).toBe(400);
  });

  it("renders HTML per edition, caches it and serves it sandboxed", async () => {
    const first = await get(DONE, "format=html&edition=client");
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(first.headers.get("x-report-cache")).toBe("miss");
    expect(first.headers.get("content-security-policy")).toMatch(/default-src 'none'.*sandbox/);
    expect(first.headers.get("content-disposition")).toBe('inline; filename="shop.example.test-report-client.html"');
    const html = await first.text();
    expect(html).toContain('data-edition="client"');
    expect(fs.readFileSync(reportFile("report-client.html"), "utf-8")).toBe(html);

    const second = await get(DONE, "format=html&edition=client");
    expect(second.headers.get("x-report-cache")).toBe("hit");
    expect(await second.text()).toBe(html);

    const tech = await get(DONE, "format=html&edition=technical&download=1");
    expect(tech.headers.get("content-disposition")).toBe('attachment; filename="shop.example.test-report-technical.html"');
    expect(await tech.text()).toContain('data-edition="technical"');
  }, 60_000);

  it("answers 304 to a matching If-None-Match", async () => {
    const res = await get(DONE, "format=html&edition=client");
    const etag = res.headers.get("etag")!;
    expect(etag).toBeTruthy();
    expect((await get(DONE, "format=html&edition=client", { "if-none-match": etag })).status).toBe(304);
    expect((await get(DONE, "format=html&edition=technical", { "if-none-match": etag })).status).toBe(200);
  });

  it("renders and caches the PDF", async () => {
    const res = await get(DONE, "format=pdf&edition=technical&download=1");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="shop.example.test-report-technical.pdf"');
    const pdf = await bytes(res);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdfPageCount(pdf)).toBeGreaterThanOrEqual(1);
    expect(fs.existsSync(reportFile("report-technical.pdf"))).toBe(true);
    expect((await get(DONE, "format=pdf&edition=technical")).headers.get("x-report-cache")).toBe("hit");
  }, 60_000);

  it("serves both CSVs from the action results", async () => {
    const f = await get(DONE, "format=csv-findings&download=1");
    expect(f.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(f.headers.get("content-disposition")).toBe('attachment; filename="shop.example.test-findings.csv"');
    expect(parseCsv(await f.text())).toHaveLength(1 + sampleFindings().length);
    const t = await get(DONE, "format=csv-tests");
    expect(parseCsv(await t.text())).toHaveLength(1 + sampleRecords().length);
    expect(fs.existsSync(reportFile("findings.csv")) && fs.existsSync(reportFile("tests.csv"))).toBe(true);
  });

  it("re-renders a cached file that is older than report.json", async () => {
    await get(DONE, "format=csv-tests");
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(reportFile("tests.csv"), old, old);
    expect((await get(DONE, "format=csv-tests")).headers.get("x-report-cache")).toBe("miss");
  });
});

describe("POST /api/runs/<id>/report", () => {
  it("regenerates, clears cached renders and emits report_ready", async () => {
    await get(DONE, "format=html&edition=client");
    const before = JSON.parse(fs.readFileSync(reportFile("report.json"), "utf-8")).generatedAt;
    const res = await post(DONE);
    expect(res.status).toBe(200);
    const { generatedAt } = await res.json();
    expect(generatedAt).not.toBe(before);
    expect(fs.existsSync(reportFile("report-client.html"))).toBe(false);
    expect(fs.existsSync(reportFile("findings.csv"))).toBe(false);
    expect(events(DONE).filter((e) => e.type === "report_ready").pop()).toMatchObject({ generatedAt });
    expect((await get(DONE, "format=html&edition=client")).headers.get("x-report-cache")).toBe("miss");
  }, 60_000);

  it("reports a failed build as 500 and a report_ready event with the error", async () => {
    builder.fail = true;
    const res = await post(DONE);
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/builder exploded/);
    expect(events(DONE).filter((e) => e.type === "report_ready").pop()).toMatchObject({ error: "builder exploded" });
  }, 60_000);
});

describe("/api/runs/<id>/report/branding", () => {
  const png = `data:image/png;base64,${makePng(40, 20).toString("base64")}`;

  it("404s for unknown runs and starts empty", async () => {
    expect((await getB(UNKNOWN)).status).toBe(404);
    expect((await putB(UNKNOWN, {})).status).toBe(404);
    expect(await (await getB(DONE)).json()).toEqual({ branding: null });
  });

  it("saves valid branding, regenerates the report and returns it", async () => {
    const branding = { clientName: "  ACME Corp ", preparedBy: "QA Team", intro: "Hello\nworld", logoDataUrl: png };
    const res = await putB(DONE, branding);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.branding).toEqual({ ...branding, clientName: "ACME Corp" });
    expect(typeof body.generatedAt).toBe("string");
    expect(JSON.parse(fs.readFileSync(reportFile("branding.json"), "utf-8"))).toEqual(body.branding);
    const model = JSON.parse(fs.readFileSync(reportFile("report.json"), "utf-8")) as ReportModel;
    expect(model.generatedAt).toBe(body.generatedAt);
    expect(model.branding).toEqual(body.branding);
    expect(await (await getB(DONE)).json()).toEqual({ branding: body.branding });
    expect(events(DONE).filter((e) => e.type === "report_ready").pop()).toMatchObject({ generatedAt: body.generatedAt });
  }, 60_000);

  it("clears fields with empty strings or null, and removes the file when nothing is left", async () => {
    const res = await putB(DONE, { clientName: "ACME", preparedBy: "", intro: null, logoDataUrl: "" });
    expect((await res.json()).branding).toEqual({ clientName: "ACME" });
    await putB(DONE, {});
    expect(fs.existsSync(reportFile("branding.json"))).toBe(false);
    expect(await (await getB(DONE)).json()).toEqual({ branding: null });
  }, 60_000);

  it("rejects SVG, oversized or fake logos, long text, wrong types and unknown fields", async () => {
    await putB(DONE, { clientName: "Keep me" });
    const big = `data:image/png;base64,${Buffer.concat([makePng(1, 1), Buffer.alloc(201 * 1024)]).toString("base64")}`;
    const jpegBytesAsPng = `data:image/png;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64")}`;
    const cases: [unknown, RegExp][] = [
      [{ logoDataUrl: "data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+" }, /logoDataUrl: .*SVG is not allowed/],
      [{ logoDataUrl: "data:image/svg+xml,<svg onload=alert(1)>" }, /logoDataUrl/],
      [{ logoDataUrl: "https://example.com/logo.png" }, /logoDataUrl/],
      [{ logoDataUrl: big }, /logoDataUrl: must be at most 200 kB/],
      [{ logoDataUrl: jpegBytesAsPng }, /logoDataUrl: is not a valid PNG image/],
      [{ clientName: "x".repeat(201) }, /clientName: must be at most 200 characters/],
      [{ preparedBy: "x".repeat(201) }, /preparedBy: must be at most 200 characters/],
      [{ intro: "x".repeat(1001) }, /intro: must be at most 1000 characters/],
      [{ clientName: 42 }, /clientName: Expected string/],
      [{ logo: png }, /Unrecognized key/],
      [[{ clientName: "a" }], /JSON object/],
      ["not json", /JSON/],
    ];
    for (const [body, error] of cases) {
      const res = await putB(DONE, body);
      expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(400);
      const json = await res.json();
      expect(json.errors.length).toBeGreaterThan(0);
      expect(json.error).toMatch(error);
    }
    expect(await (await getB(DONE)).json()).toEqual({ branding: { clientName: "Keep me" } }); // unchanged
    expect((await putB(DONE, { intro: "x".repeat(1000), clientName: "y".repeat(200) })).status).toBe(200); // limits are inclusive
  }, 60_000);

  it("refuses bodies far over the logo limit with 413", async () => {
    const res = await putB(DONE, { logoDataUrl: `data:image/png;base64,${"A".repeat(400 * 1024)}` });
    expect(res.status).toBe(413);
  });

  it("saves branding on an unfinished run without regenerating", async () => {
    const before = builder.calls;
    const res = await putB(RUNNING, { clientName: "Later" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ branding: { clientName: "Later" }, generatedAt: null });
    expect(builder.calls).toBe(before);
    expect(fs.existsSync(path.join(data, "runs", RUNNING, "report", "branding.json"))).toBe(true);
  });
});

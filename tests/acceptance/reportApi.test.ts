// Acceptance (Phase 3): report API life cycle, calling the route handlers directly with NextRequest.
// - 404 for an unknown run, 409 while a run is unfinished;
// - a cancelled run still gets a report that shows what didn't run; after a resume the report is
//   rebuilt (second report_ready) from the completed run;
// - POST regenerates; GET rebuilds report.json when it is missing;
// - branding: GET/PUT round trip (zod-validated), shown on the client edition cover, escaped;
//   SVG / GIF / remote logos, logos over 200 kB and overlong fields are rejected with 400.
import fs from "fs";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ReportBranding, ReportModel } from "@/lib/report/types";
import { readRunState } from "@/lib/runs/runStore";
import type { RunEvent } from "@/lib/runs/types";
import { createQaRun, QaEnv, startQaEnv, STARTER_PRESET, waitFor, withoutAiKeys } from "./helpers";
import { brandingRequest, brandingRoute, getReport, htmlText, makePng, markupWithoutStyles, pdfText, pngDataUrl, reportRequest, reportRoute } from "./reportHelpers";

let env: QaEnv;
let restoreKeys: () => void;
let runId = "";
let runDir = "";

const reportJson = () => path.join(runDir, "report", "report.json");
const readModel = (): ReportModel => JSON.parse(fs.readFileSync(reportJson(), "utf-8"));
const events = (): RunEvent[] => env.manager.eventLog(runId).readSince(0);
const readyEvents = () => events().filter((e) => e.type === "report_ready") as Extract<RunEvent, { type: "report_ready" }>[];

async function getBranding(id = runId): Promise<{ status: number; body: any }> {
  const route = await brandingRoute();
  const res = await route.GET(brandingRequest(id, "GET"), { params: { runId: id } });
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function putBranding(body: unknown, id = runId): Promise<{ status: number; body: any }> {
  const route = await brandingRoute();
  const res = await route.PUT(brandingRequest(id, "PUT", body), { params: { runId: id } });
  return { status: res.status, body: await res.json().catch(() => null) };
}
/** The branding object from a GET/PUT response, whether wrapped ({ branding }) or not. */
const brandingOf = (body: any): ReportBranding | null => (body && typeof body === "object" && "branding" in body ? body.branding : body);

beforeAll(async () => {
  restoreKeys = withoutAiKeys();
  env = await startQaEnv({ appManager: true });
});
afterAll(async () => {
  restoreKeys?.();
  await env?.close();
});

describe("unknown runs", () => {
  const ghost = "run-0000000000000-qa404";
  it("report GET (every format) and POST → 404", async () => {
    const route = await reportRoute();
    for (const format of ["json", "html", "pdf", "csv-findings", "csv-tests"]) {
      const res = await route.GET(reportRequest(ghost, { format, edition: "client" }), { params: { runId: ghost } });
      expect(res.status, format).toBe(404);
    }
    const post = await route.POST(reportRequest(ghost, {}, { method: "POST" }), { params: { runId: ghost } });
    expect(post.status).toBe(404);
  });

  it("branding GET and PUT → 404", async () => {
    expect((await getBranding(ghost)).status).toBe(404);
    expect((await putBranding({ clientName: "Nobody" }, ghost)).status).toBe(404);
  });

  it("an invalid run id is refused (400 or 404), never joined into a path", async () => {
    const route = await reportRoute();
    for (const bad of ["../../etc", "run-..%2F..%2Fx", "not-a-run"]) {
      const res = await route.GET(reportRequest(bad, { format: "json" }), { params: { runId: bad } });
      expect([400, 404], bad).toContain(res.status);
    }
  });
});

describe("unfinished, cancelled and resumed run", () => {
  let firstReady: Extract<RunEvent, { type: "report_ready" }>;
  let cancelledModel: ReportModel;

  beforeAll(async () => {
    const created = createQaRun(env, STARTER_PRESET);
    runId = created.runId;
    runDir = path.join(env.dataDir, "runs", runId);
  });

  it("while the run is running: GET and POST → 409", async () => {
    await waitFor(() => readRunState(runId)?.status === "running", 60_000, "run running");
    const route = await reportRoute();
    for (const format of ["json", "html", "pdf"]) {
      const res = await route.GET(reportRequest(runId, { format, edition: "client" }), { params: { runId } });
      expect(res.status, format).toBe(409);
    }
    const post = await route.POST(reportRequest(runId, {}, { method: "POST" }), { params: { runId } });
    expect(post.status).toBe(409);
    expect(readRunState(runId)?.status, "still running: the 409s were tested on an unfinished run").toBe("running");
  });

  it("cancelling after discover: the run is cancelled and still gets a report", async () => {
    await waitFor(() => readRunState(runId)?.actions.find((a) => a.id === "discover")?.status === "succeeded", 180_000, "discover succeeded");
    expect(env.manager.cancel(runId)).toBe(true);
    await env.manager.idle();
    const state = readRunState(runId)!;
    expect(state.status).toBe("cancelled");
    expect(state.actions.some((a) => a.status === "cancelled"), JSON.stringify(state.actions.map((a) => [a.id, a.status]))).toBe(true);
    const ready = readyEvents();
    expect(ready, "report_ready after the cancel").toHaveLength(1);
    firstReady = ready[0];
    expect(firstReady.error, `report error: ${firstReady.error}`).toBeUndefined();
    expect(fs.existsSync(reportJson())).toBe(true);
    cancelledModel = readModel();
    expect(cancelledModel.run.status).toBe("cancelled");
  });

  it("the cancelled run's report shows what didn't run", async () => {
    const state = readRunState(runId)!;
    const notRun = state.actions.filter((a) => a.status !== "succeeded");
    expect(notRun.length).toBeGreaterThan(0);
    for (const a of state.actions) {
      expect(cancelledModel.actions.find((x) => x.id === a.id)?.status, a.id).toBe(a.status);
      expect(cancelledModel.sections.find((s) => s.actionId === a.id)?.status, `section ${a.id}`).toBe(a.status);
    }
    const r = await getReport(runId, "html", "client");
    expect(r.status).toBe(200);
    const text = htmlText(r.text);
    expect(text).toMatch(/cancel|did not run|didn't run|not run/i);
    for (const a of notRun) expect(text, `label of ${a.id}`).toContain(a.label);
  });

  it("after a resume the run completes and the report is rebuilt (second report_ready)", async () => {
    env.manager.resume(runId);
    await env.manager.idle();
    const state = readRunState(runId)!;
    expect(["completed", "completed_with_errors"]).toContain(state.status);
    const ready = readyEvents();
    expect(ready).toHaveLength(2);
    expect(ready[1].error).toBeUndefined();
    expect(Date.parse(ready[1].generatedAt)).toBeGreaterThan(Date.parse(firstReady.generatedAt));
    const model = readModel();
    expect(model.generatedAt).toBe(ready[1].generatedAt);
    expect(model.run.status).toBe(state.status);
    for (const a of state.actions) expect(model.sections.find((s) => s.actionId === a.id)?.status, a.id).toBe(a.status);
  });
});

describe("regenerate", () => {
  it("POST regenerates report.json and returns { generatedAt }", async () => {
    const before = readModel().generatedAt;
    await new Promise((r) => setTimeout(r, 20));
    const route = await reportRoute();
    const res = await route.POST(reportRequest(runId, {}, { method: "POST" }), { params: { runId } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Date.parse(body.generatedAt)).toBeGreaterThan(Date.parse(before));
    expect(readModel().generatedAt).toBe(body.generatedAt);
  });

  it("POST drops cached renders, so the next GET renders from the new model", async () => {
    expect((await getReport(runId, "html", "client")).status).toBe(200);
    const route = await reportRoute();
    const res = await route.POST(reportRequest(runId, {}, { method: "POST" }), { params: { runId } });
    expect(res.status).toBe(200);
    const { generatedAt } = await res.json();
    const json = await getReport(runId, "json");
    expect(JSON.parse(json.text).generatedAt).toBe(generatedAt);
  });

  it("GET rebuilds report.json when it is missing", async () => {
    fs.rmSync(reportJson());
    const r = await getReport(runId, "json");
    expect(r.status).toBe(200);
    expect(fs.existsSync(reportJson())).toBe(true);
    expect(JSON.parse(r.text).run.runId).toBe(runId);
  });
});

describe("branding", () => {
  const logo = pngDataUrl(makePng(48, 24));
  const VALID: ReportBranding = {
    clientName: "Acme Bakery Ltd",
    preparedBy: 'QA Studio <b>bold</b> & "friends"',
    intro: "This report summarises the automated checks we ran on your website in December.",
    logoDataUrl: logo,
  };
  const SENTINEL: ReportBranding = { clientName: "Sentinel Co", preparedBy: "QA", intro: "unchanged" };

  it("GET before any branding: 200 and empty", async () => {
    const r = await getBranding();
    expect(r.status).toBe(200);
    const b = brandingOf(r.body);
    expect(b === null || Object.keys(b).length === 0, JSON.stringify(r.body)).toBe(true);
  });

  it("PUT saves branding.json, regenerates the report, and GET returns it", async () => {
    const before = readModel().generatedAt;
    const r = await putBranding(VALID);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(brandingOf(r.body)).toEqual(VALID);
    expect(JSON.parse(fs.readFileSync(path.join(runDir, "report", "branding.json"), "utf-8"))).toEqual(VALID);
    const model = readModel();
    expect(model.branding).toEqual(VALID);
    expect(Date.parse(model.generatedAt)).toBeGreaterThan(Date.parse(before));
    const g = await getBranding();
    expect(g.status).toBe(200);
    expect(brandingOf(g.body)).toEqual(VALID);
  });

  it("the client edition cover shows the branding (escaped), before the first section", async () => {
    const r = await getReport(runId, "html", "client");
    expect(r.status).toBe(200);
    const markup = markupWithoutStyles(r.text);
    const text = htmlText(r.text);
    for (const v of [VALID.clientName!, VALID.preparedBy!, VALID.intro!]) expect(text, v).toContain(v);
    // cover = before the first <h2> (the first report section)
    const firstH2 = r.text.search(/<h2\b/i);
    expect(firstH2).toBeGreaterThan(0);
    expect(r.text.indexOf("Acme Bakery Ltd")).toBeGreaterThan(-1);
    expect(r.text.indexOf("Acme Bakery Ltd")).toBeLessThan(firstH2);
    // the logo is embedded as an image on the cover
    const logoImg = [...r.text.matchAll(/<img\b[^>]*src=["'](data:image\/(png|jpeg)[^"']*)["'][^>]*>/gi)].find((m) => m.index! < firstH2);
    expect(logoImg, "a PNG/JPEG data-URI image on the cover").toBeTruthy();
    // user text is escaped, never markup
    expect(r.text).not.toContain("<b>bold</b>");
    expect(markup).toContain("<b>bold</b>"); // decoded text in markupWithoutStyles = it was escaped in the HTML
  });

  it("the client PDF cover shows the client name", async () => {
    const r = await getReport(runId, "pdf", "client");
    expect(r.status).toBe(200);
    expect(pdfText(r.body)).toContain("Acme Bakery Ltd");
  });

  it("boundary values are accepted: 200-character names, a 1,000-character intro, a JPEG logo", async () => {
    const jpeg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]).toString("base64")}`;
    const r = await putBranding({ clientName: "C".repeat(200), preparedBy: "P".repeat(200), intro: "I".repeat(1000), logoDataUrl: jpeg });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // restore a known value for the rejection tests
    expect((await putBranding(SENTINEL)).status).toBe(200);
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`;
  const big = makePng(300, 300, { noise: true }); // ≈ 270 kB of incompressible pixels
  const REJECT: [string, unknown][] = [
    ["an SVG logo", { ...SENTINEL, logoDataUrl: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}` }],
    ["an SVG logo (utf8 data URL)", { ...SENTINEL, logoDataUrl: `data:image/svg+xml;utf8,${svg}` }],
    ["a GIF logo", { ...SENTINEL, logoDataUrl: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" }],
    ["a remote logo URL", { ...SENTINEL, logoDataUrl: "https://evil.example/logo.png" }],
    ["a javascript: logo", { ...SENTINEL, logoDataUrl: "javascript:alert(1)" }],
    ["a PNG logo over 200 kB", { ...SENTINEL, logoDataUrl: pngDataUrl(big) }],
    ["a client name over 200 characters", { ...SENTINEL, clientName: "C".repeat(201) }],
    ["a prepared-by over 200 characters", { ...SENTINEL, preparedBy: "P".repeat(201) }],
    ["an intro over 1,000 characters", { ...SENTINEL, intro: "I".repeat(1001) }],
    ["a non-string client name", { ...SENTINEL, clientName: 42 }],
    ["malformed JSON", "{ not json"],
  ];

  it("the oversized PNG really is over 200 kB", () => {
    expect(big.length).toBeGreaterThan(200 * 1024);
  });

  it.each(REJECT)("PUT with %s → 400 { error }, branding unchanged", async (_name, body) => {
    const r = await putBranding(body);
    expect(r.status, JSON.stringify(r.body)?.slice(0, 200)).toBe(400);
    expect(typeof r.body?.error).toBe("string");
    expect(brandingOf((await getBranding()).body)).toEqual(SENTINEL);
    expect(readModel().branding).toEqual(SENTINEL);
  });
});

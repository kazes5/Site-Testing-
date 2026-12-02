// Acceptance (Phase 3): the report formats through GET /api/runs/<id>/report (route handler called
// directly with a NextRequest) after a Starter-tests run on the fixture /qa/ section:
// - client edition (HTML + PDF) has no rule ids, locators, request lines or stack traces; the
//   technical edition has them;
// - PDF: %PDF, A4, more than one page, the host in the text (header/footer);
// - CSV: RFC 4180, one row per finding / test record, formula injection neutralised;
// - no secrets in any format or in any file under report/ (cookie value, typed passwords, auth headers).
import fs from "fs";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FormValidationData, TestActionData } from "@/lib/actions/results";
import type { Finding } from "@/lib/actions/types";
import type { GeneratedTest } from "@/lib/steps/types";
import type { ReportModel } from "@/lib/report/types";
import { listFiles, QaEnv, QaRun, runQa, startQaEnv, STARTER_PRESET, withoutAiKeys } from "./helpers";
import {
  compact,
  COOKIE_VALUE,
  FORMULA_START,
  getReport,
  headerSecretHits,
  htmlText,
  markupWithoutStyles,
  parseCsv,
  pdfPageCount,
  pdfText,
  reportFileTexts,
  reportRequest,
  reportRoute,
} from "./reportHelpers";

type Resp = Awaited<ReturnType<typeof getReport>>;
type Edition = "client" | "technical";

let env: QaEnv;
let run: QaRun;
let restoreKeys: () => void;
const cache = new Map<string, Promise<Resp>>();

/** One GET per (format, edition, download), shared between tests. */
function fetchReport(format: string, edition?: Edition, download = false): Promise<Resp> {
  const key = `${format}|${edition ?? ""}|${download}`;
  if (!cache.has(key)) cache.set(key, getReport(run.runId, format, edition, download ? { download: "1" } : {}));
  return cache.get(key)!;
}
async function ok(format: string, edition?: Edition, download = false): Promise<Resp> {
  const r = await fetchReport(format, edition, download);
  expect(r.status, `${format}/${edition ?? "-"}: ${r.status} ${r.status >= 400 ? r.text.slice(0, 300) : ""}`).toBe(200);
  return r;
}

const ALL: [string, Edition | undefined][] = [
  ["json", undefined],
  ["html", "client"],
  ["html", "technical"],
  ["pdf", "client"],
  ["pdf", "technical"],
  ["csv-findings", undefined],
  ["csv-tests", undefined],
];

function allFindings(r: QaRun = run): Finding[] {
  return r.state.actions.filter((a) => r.hasResult(a.id)).flatMap((a) => r.result(a.id).findings);
}
const ruleIds = () => [...new Set(allFindings().map((f) => f.ruleId))];
/** Locators the actions recorded (e.g. "#signup-nv", "cookie:sid", role=… selectors). */
const locators = () => [...new Set(allFindings().map((f) => f.locator).filter((l): l is string => !!l && l.length >= 4))];

/** Password values the form-validation tests type (only data.tests may hold them). */
function passwordValues(): string[] {
  const tests: GeneratedTest[] = run.result<FormValidationData>("form-validation").data.tests;
  const out = new Set<string>();
  for (const t of tests) for (const s of t.steps) if (s.op === "fill" && /su-pw|password|passwort|pwd/i.test(s.locator) && s.value.length >= 4) out.add(s.value);
  return [...out];
}

const REQUEST_LINE = /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(https?:\/\/|\/)[^\s"'<]*/;
const STACK_FRAME = /\bat\s+[^\s()]+\s*\(?(?:https?:\/\/|file:|\/)[^\s)]*:\d+:\d+\)?/;
const ROLE_LOCATOR = /\brole=[a-z]+\[name=/i;

beforeAll(async () => {
  restoreKeys = withoutAiKeys();
  env = await startQaEnv({ appManager: true });
  run = await runQa(env, STARTER_PRESET);
});
afterAll(async () => {
  restoreKeys?.();
  await env?.close();
});

describe("report API: every format", () => {
  it("the run completed and its report is ready", () => {
    expect(run.state.status).toBe("completed");
    const ready = run.events.filter((e) => e.type === "report_ready").pop() as { error?: string } | undefined;
    expect(ready, "report_ready event").toBeTruthy();
    expect(ready!.error).toBeUndefined();
  });

  it.each(ALL)("GET format=%s edition=%s → 200 with the right content type", async (format, edition) => {
    const r = await ok(format, edition);
    const expected: Record<string, RegExp> = {
      json: /^application\/json/,
      html: /^text\/html/,
      pdf: /^application\/pdf/,
      "csv-findings": /^text\/csv/,
      "csv-tests": /^text\/csv/,
    };
    expect(r.type).toMatch(expected[format]);
    expect(r.body.length).toBeGreaterThan(format.startsWith("csv") ? 50 : 1000);
  });

  it.each(ALL)("download=1 for format=%s edition=%s → attachment with a matching file name", async (format, edition) => {
    const r = await ok(format, edition, true);
    expect(r.disposition).toMatch(/^attachment/i);
    const ext: Record<string, string> = { json: "json", html: "html", pdf: "pdf", "csv-findings": "csv", "csv-tests": "csv" };
    expect(r.disposition).toMatch(new RegExp(`filename\\*?=[^;]*\\.${ext[format]}"?`, "i"));
    if (format === "csv-findings") expect(r.disposition).toMatch(/findings/i);
    if (format === "csv-tests") expect(r.disposition).toMatch(/tests/i);
  });

  it("format=json is report/report.json", async () => {
    const r = await ok("json");
    const onDisk = JSON.parse(fs.readFileSync(path.join(run.runDir, "report", "report.json"), "utf-8")) as ReportModel;
    expect(JSON.parse(r.text)).toEqual(onDisk);
    expect(onDisk.run.runId).toBe(run.runId);
  });

  it("renders are cached next to report.json", async () => {
    for (const [f, e] of ALL) await ok(f, e);
    const files = listFiles(path.join(run.runDir, "report"));
    for (const f of ["report.json", "report-client.html", "report-technical.html", "report-client.pdf", "report-technical.pdf", "findings.csv", "tests.csv"])
      expect(files, f).toContain(f);
  });

  it("an unknown format or edition → 400", async () => {
    const route = await reportRoute();
    for (const q of [{ format: "docx" }, { format: "html", edition: "secret" }] as Record<string, string>[]) {
      const res = await route.GET(reportRequest(run.runId, q), { params: { runId: run.runId } });
      expect(res.status, JSON.stringify(q)).toBe(400);
    }
  });
});

describe("HTML: self-contained, both editions", () => {
  it.each(["client", "technical"] as const)("%s: a complete document with the report root, no external resources", async (edition) => {
    const { text: html } = await ok("html", edition);
    expect(html.trimStart().slice(0, 15).toLowerCase()).toBe("<!doctype html>");
    expect(html).toMatch(/<html[^>]*\blang=/i);
    expect(html).toMatch(/<title>[^<]+<\/title>/i);
    expect(html).toContain(`data-edition="${edition}"`);
    expect(html).toMatch(/class="[^"]*\breport-doc\b/);
    // self-contained: no scripts, no external stylesheets/images/fonts
    expect(html).not.toMatch(/<script\b[^>]*\bsrc=/i);
    expect(html).not.toMatch(/<link\b[^>]*rel=["']?stylesheet/i);
    expect(html).not.toMatch(/url\(\s*["']?https?:/i);
    expect(html).not.toMatch(/@import/i);
    for (const m of html.matchAll(/<(img|source|iframe|video|audio|embed|object)\b[^>]*\b(src|srcset|data)=["']?([^"'\s>]+)/gi))
      expect(m[3], `${m[1]} ${m[2]}`).toMatch(/^data:/);
    // the site-map image and screenshots are embedded
    expect(html).toMatch(/<img\b[^>]*src=["']data:image\/(png|jpeg|webp)/i);
  });

  it.each(["client", "technical"] as const)("%s: shows the host, the test totals and the top issues", async (edition) => {
    const { text: html } = await ok("html", edition);
    const text = htmlText(html);
    const model = JSON.parse((await ok("json")).text) as ReportModel;
    expect(text).toContain(model.run.host);
    expect(text).toContain(String(model.summary.tests.passed));
    expect(text).toContain(String(model.summary.tests.failed));
    for (const t of model.summary.topIssues) expect(text, `top issue ${t.rank}`).toContain(edition === "client" ? t.plainTitle : t.title);
  });

  it("client edition: no rule ids, locators, request lines or stack traces in the markup", async () => {
    const { text: html } = await ok("html", "client");
    const markup = markupWithoutStyles(html);
    const leaks: string[] = [];
    for (const id of ruleIds()) if (markup.includes(id)) leaks.push(`rule id ${id}`);
    for (const loc of locators()) if (markup.includes(loc)) leaks.push(`locator ${loc}`);
    if (ROLE_LOCATOR.test(markup)) leaks.push(`role locator ${markup.match(ROLE_LOCATOR)![0]}`);
    if (markup.includes(" >> ")) leaks.push("selector chain >>");
    const text = htmlText(html);
    if (REQUEST_LINE.test(text)) leaks.push(`request line ${text.match(REQUEST_LINE)![0]}`);
    if (STACK_FRAME.test(text)) leaks.push(`stack frame ${text.match(STACK_FRAME)![0]}`);
    expect(leaks).toEqual([]);
  });

  it("technical edition: rule ids, locators and the per-page appendix", async () => {
    const { text: html } = await ok("html", "technical");
    const markup = markupWithoutStyles(html);
    for (const id of ruleIds()) expect(markup, `rule id ${id}`).toContain(id);
    const locs = locators();
    expect(locs.length, "the run recorded locators").toBeGreaterThan(0);
    for (const loc of locs) expect(markup, `locator ${loc}`).toContain(loc);
    const model = JSON.parse((await ok("json")).text) as ReportModel;
    for (const p of model.pages) expect(markup, `appendix page ${p.url}`).toContain(new URL(p.url).pathname);
  });

  it("client edition: plain-language finding titles from the rule catalog", async () => {
    const text = htmlText((await ok("html", "client")).text);
    const model = JSON.parse((await ok("json")).text) as ReportModel;
    for (const s of model.sections) for (const g of s.findings) expect(text, `${s.actionId}: ${g.plainTitle}`).toContain(g.plainTitle);
  });
});

describe("PDF", () => {
  it.each(["client", "technical"] as const)("%s: %PDF, A4, more than one page, host in the text", async (edition) => {
    const { body } = await ok("pdf", edition);
    expect(body.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const pages = pdfPageCount(body);
    expect(pages, "page count").toBeGreaterThan(1);
    // A4 = 595.28 × 841.89 pt (Chromium rounds slightly)
    const box = body.toString("latin1").match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
    expect(box, "MediaBox").toBeTruthy();
    expect(Math.abs(Number(box![1]) - 595.28)).toBeLessThan(3);
    expect(Math.abs(Number(box![2]) - 841.89)).toBeLessThan(3);
    const text = pdfText(body);
    expect(text).toContain(env.host);
    // header/footer on every page: the host appears at least once per page
    expect(text.split(env.host).length - 1, "host occurrences").toBeGreaterThanOrEqual(pages);
  });

  it("client PDF: no rule ids, locators, request lines or stack traces", async () => {
    const text = pdfText((await ok("pdf", "client")).body);
    expect(text.length, "extracted text").toBeGreaterThan(500);
    const flat = compact(text);
    const leaks: string[] = [];
    for (const id of ruleIds()) if (flat.includes(id)) leaks.push(`rule id ${id}`);
    for (const loc of locators()) if (flat.includes(compact(loc))) leaks.push(`locator ${loc}`);
    if (/role=[a-z]+\[name=/i.test(flat)) leaks.push("role locator");
    if (REQUEST_LINE.test(text)) leaks.push(`request line ${text.match(REQUEST_LINE)![0]}`);
    if (STACK_FRAME.test(text)) leaks.push(`stack frame ${text.match(STACK_FRAME)![0]}`);
    expect(leaks).toEqual([]);
  });

  it("technical PDF: rule ids and locators are there", async () => {
    const flat = compact(pdfText((await ok("pdf", "technical")).body));
    for (const id of ruleIds()) expect(flat, `rule id ${id}`).toContain(id);
    for (const loc of locators()) expect(flat, `locator ${loc}`).toContain(compact(loc));
  });

  it("technical PDF has at least as many pages as the client PDF", async () => {
    const client = pdfPageCount((await ok("pdf", "client")).body);
    const technical = pdfPageCount((await ok("pdf", "technical")).body);
    expect(technical).toBeGreaterThanOrEqual(client);
  });
});

describe("CSV", () => {
  function table(text: string): { header: string[]; rows: string[][] } {
    const all = parseCsv(text).filter((r) => !(r.length === 1 && r[0] === ""));
    expect(all.length).toBeGreaterThan(0);
    const [header, ...rows] = all;
    expect(header.length, `header: ${header.join(",")}`).toBeGreaterThanOrEqual(3);
    for (const [i, r] of rows.entries()) expect(r.length, `row ${i + 1} has ${r.length} cells, header ${header.length}`).toBe(header.length);
    return { header, rows };
  }

  it("findings.csv: RFC 4180, one row per finding, every rule id, no formula-like cell", async () => {
    const { text } = await ok("csv-findings");
    const { header, rows } = table(text);
    expect(rows.length).toBe(allFindings().length);
    const cells = rows.flat();
    for (const id of ruleIds()) expect(cells, id).toContain(id);
    expect(header.some((h) => /rule/i.test(h))).toBe(true);
    expect(header.some((h) => /severity/i.test(h))).toBe(true);
    const formulaLike = [...header, ...cells].filter((c) => FORMULA_START.test(c));
    expect(formulaLike).toEqual([]);
  });

  it("tests.csv: RFC 4180, one row per test record, status counts match the summary", async () => {
    const { text } = await ok("csv-tests");
    const { header, rows } = table(text);
    const model = JSON.parse((await ok("json")).text) as ReportModel;
    const total = model.summary.tests.passed + model.summary.tests.failed + model.summary.tests.skipped;
    expect(rows.length).toBe(total);
    const statusCol = header.findIndex((h) => /status/i.test(h));
    expect(statusCol, `status column in ${header.join(",")}`).toBeGreaterThanOrEqual(0);
    const count = (s: string) => rows.filter((r) => r[statusCol] === s).length;
    expect({ passed: count("passed"), failed: count("failed"), skipped: count("skipped") }).toEqual(model.summary.tests);
    const recordIds = run.state.actions
      .filter((a) => run.hasResult(a.id))
      .flatMap((a) => (run.result<Partial<TestActionData>>(a.id).data?.records ?? []).map((r) => r.id));
    const cells = new Set(rows.flat());
    for (const id of recordIds) expect(cells.has(id), `test id ${id} in tests.csv`).toBe(true);
    expect([...header, ...rows.flat()].filter((c) => FORMULA_START.test(c))).toEqual([]);
  });
});

describe("no secrets in any format", () => {
  it("cookie value, typed passwords and auth/cookie header values appear in no response and no file under report/", async () => {
    const bodies: { name: string; text: string }[] = [];
    for (const [f, e] of ALL) {
      const r = await ok(f, e);
      bodies.push({ name: `GET ${f} ${e ?? ""}`, text: f === "pdf" ? pdfText(r.body) + "\n" + r.body.toString("latin1") : r.text });
    }
    const files = reportFileTexts(run.runDir);
    expect(files.map((f) => f.file)).toContain("report.json");
    const passwords = passwordValues();
    expect(passwords.length, "the form-validation tests type password values").toBeGreaterThan(0);
    const leaks: string[] = [];
    for (const { name, text } of [...bodies, ...files.map((f) => ({ name: `report/${f.file}`, text: f.text }))]) {
      if (text.includes(COOKIE_VALUE)) leaks.push(`${name}: cookie value ${COOKIE_VALUE}`);
      for (const pw of passwords) if (text.includes(pw)) leaks.push(`${name}: password value ${pw}`);
      for (const hit of headerSecretHits(text)) leaks.push(`${name}: header ${hit}`);
    }
    expect(leaks).toEqual([]);
  });
});

// A copy of the finished run with hostile values planted in the action results: spreadsheet
// formulas, CSV metacharacters and (defence in depth, PLAN §6 "redacted in … the report") a
// request with an Authorization / Cookie header and a token in the query string.
describe("hostile values in the action results (tampered copy of the run)", () => {
  const SECRET = "SECRET-TOKEN-QA-9f8e7d6c5b4a";
  const FORMULAS = ['=HYPERLINK("http://evil.example/x","click")', "+SUM(1,2)", "-2+3", "@cmd|' /C calc'!A0", "\tTAB-led", "\rCR-led"];
  const TRICKY = 'Quote " comma , and\nnewline end';
  let copyId = "";
  let copyDir = "";
  let csvFindings: Resp;
  let csvTests: Resp;
  let technical: Resp;
  let client: Resp;
  let json: Resp;

  beforeAll(async () => {
    copyId = `run-${Date.now()}-qainject`;
    copyDir = path.join(env.dataDir, "runs", copyId);
    fs.cpSync(run.runDir, copyDir, { recursive: true });
    fs.rmSync(path.join(copyDir, "report"), { recursive: true, force: true });
    const runJson = path.join(copyDir, "run.json");
    fs.writeFileSync(runJson, JSON.stringify({ ...JSON.parse(fs.readFileSync(runJson, "utf-8")), runId: copyId }, null, 2));

    const linksFile = path.join(copyDir, "actions", "links", "result.json");
    const links = JSON.parse(fs.readFileSync(linksFile, "utf-8"));
    const base = links.findings[0] as Finding;
    const planted: Finding[] = FORMULAS.map((title, i) => ({
      ...base,
      id: `ffff0000000000${String(i).padStart(2, "0")}`,
      ruleId: "links:broken",
      severity: "minor",
      title,
      description: i === 0 ? TRICKY : `${title} description`,
      recommendation: "=1+1 recommendation",
      locator: undefined,
      evidence: { snippet: "=cmd()" },
    }));
    planted.push({
      ...base,
      id: "ffff00000000ffff",
      ruleId: "links:qa-planted-request", // its own group, so the request is the only affected entry
      severity: "serious",
      title: "Request with credentials",
      description: "planted",
      recommendation: "planted",
      evidence: {
        request: {
          method: "GET",
          url: `${env.site.url}qa/?token=${SECRET}&page=2`,
          headers: { authorization: `Bearer ${SECRET}`, cookie: `sid=${COOKIE_VALUE}`, accept: "text/html" },
        },
      },
    });
    links.findings.push(...planted);
    links.summary.findingCounts.minor = (links.summary.findingCounts.minor ?? 0) + FORMULAS.length;
    links.summary.findingCounts.serious = (links.summary.findingCounts.serious ?? 0) + 1;
    fs.writeFileSync(linksFile, JSON.stringify(links, null, 2));

    const smokeFile = path.join(copyDir, "actions", "smoke", "result.json");
    const smoke = JSON.parse(fs.readFileSync(smokeFile, "utf-8"));
    smoke.data.records[0].title = "=1+1 smoke record";
    const t = smoke.data.tests.find((x: GeneratedTest) => x.id === smoke.data.records[0].id);
    if (t) t.title = "=1+1 smoke record";
    smoke.data.records[1].title = TRICKY;
    fs.writeFileSync(smokeFile, JSON.stringify(smoke, null, 2));

    // regenerate through the API, then render
    const route = await reportRoute().catch(() => null);
    if (route) await route.POST(reportRequest(copyId, {}, { method: "POST" }), { params: { runId: copyId } }).catch(() => null);
    csvFindings = await getReport(copyId, "csv-findings").catch((e) => ({ status: 0, text: String(e) }) as Resp);
    csvTests = await getReport(copyId, "csv-tests").catch((e) => ({ status: 0, text: String(e) }) as Resp);
    technical = await getReport(copyId, "html", "technical").catch((e) => ({ status: 0, text: String(e) }) as Resp);
    client = await getReport(copyId, "html", "client").catch((e) => ({ status: 0, text: String(e) }) as Resp);
    json = await getReport(copyId, "json").catch((e) => ({ status: 0, text: String(e) }) as Resp);
  });

  it("findings.csv neutralises every formula-like cell and round-trips CSV metacharacters", () => {
    expect(csvFindings.status, csvFindings.text.slice(0, 300)).toBe(200);
    const rows = parseCsv(csvFindings.text);
    const cells = rows.flat();
    expect(cells.filter((c) => FORMULA_START.test(c))).toEqual([]);
    for (const f of FORMULAS) {
      const cell = cells.find((c) => c.endsWith(f.trim()) || c.endsWith(f.slice(1)));
      expect(cell, `planted title ${JSON.stringify(f)}`).toBeTruthy();
      expect(FORMULA_START.test(cell!), `${JSON.stringify(cell)} is neutralised`).toBe(false);
    }
    expect(cells, "quotes, commas and newlines survive RFC 4180 quoting").toContain(TRICKY);
    expect(rows.slice(1).length).toBe(allFindings().length + FORMULAS.length + 1);
  });

  it("tests.csv neutralises formula-like test titles and round-trips CSV metacharacters", () => {
    expect(csvTests.status, csvTests.text.slice(0, 300)).toBe(200);
    const cells = parseCsv(csvTests.text).flat();
    expect(cells.filter((c) => FORMULA_START.test(c))).toEqual([]);
    expect(cells.some((c) => c.endsWith("=1+1 smoke record"))).toBe(true);
    expect(cells).toContain(TRICKY);
  });

  it("the technical edition shows the planted request, redacted; the client edition does not show it", () => {
    expect(technical.status, technical.text.slice(0, 300)).toBe(200);
    const text = htmlText(technical.text);
    // any readable shape ("GET http://…" or the redacted request as JSON): method, URL, redaction marker
    expect(text).toMatch(/\/qa\/\?token=(\[REDACTED\]|%5BREDACTED%5D)/);
    expect(text).toMatch(/\bGET\b/);
    expect(text).toMatch(/authorization["']?\s*[:=]\s*["']?\[REDACTED\]/i);
    expect(client.status).toBe(200);
    const clientText = htmlText(client.text);
    expect(clientText).not.toContain("token=");
    expect(clientText.toLowerCase()).not.toContain("authorization");
  });

  it("planted credentials are redacted in report.json, the technical HTML and the CSVs", () => {
    for (const [name, r] of [["json", json], ["technical html", technical], ["findings.csv", csvFindings], ["tests.csv", csvTests]] as const) {
      expect(r.status, name).toBe(200);
      expect(r.text.includes(SECRET), `${name} contains the planted token`).toBe(false);
      expect(r.text.includes(COOKIE_VALUE), `${name} contains the cookie value`).toBe(false);
      expect(headerSecretHits(r.text), name).toEqual([]);
    }
    for (const f of reportFileTexts(copyDir)) {
      expect(f.text.includes(SECRET), `report/${f.file}`).toBe(false);
      expect(f.text.includes(COOKIE_VALUE), `report/${f.file}`).toBe(false);
    }
  });
});

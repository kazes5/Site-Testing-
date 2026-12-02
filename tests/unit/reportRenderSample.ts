// Test helpers for the report renderer and API (dev B): a minimal but complete ReportModel,
// a run folder with action results, screenshots and a graph, and a tiny PNG encoder (no
// image packages). The real model builder (dev A) is not used here.
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { buildSiteGraph } from "@/lib/map/graph";
import type { Finding, Severity } from "@/lib/actions/types";
import type { TestRecord } from "@/lib/steps/types";
import type { RunState } from "@/lib/runs/types";
import type { ReportModel, ReportSection } from "@/lib/report/types";

// ---------- PNG ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** An RGB PNG with horizontal colour bands (so it is not trivially compressible). */
export function makePng(width: number, height: number): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const o = row + 1 + x * 3;
      raw[o] = (x * 7 + y) & 0xff;
      raw[o + 1] = (y * 3) & 0xff;
      raw[o + 2] = ((x ^ y) * 5) & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
export function pngSize(buf: Buffer): { width: number; height: number } {
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

// ---------- model ----------
const zero = (): Record<Severity, number> => ({ critical: 0, serious: 0, moderate: 0, minor: 0, info: 0 });

export const SAMPLE_HOST = "shop.example.test";

/** A ReportModel with `pages` crawled pages; every page gets a few findings so long models paginate. */
export function sampleModel(opts: { runId?: string; pages?: number; graphImage?: boolean } = {}): ReportModel {
  const runId = opts.runId ?? "run-1700000000000-abcdef";
  const n = opts.pages ?? 4;
  const base = `https://${SAMPLE_HOST}`;
  const pageIds = Array.from({ length: n }, (_, i) => (i === 0 ? "home" : `page-${i}`));
  const urlOf = (i: number) => (i === 0 ? `${base}/` : `${base}/section/page-${i}`);
  const linkGroups = [
    {
      ruleId: "links:broken",
      severity: "serious" as Severity,
      title: "Broken internal link",
      plainTitle: "Some links lead nowhere",
      whatItMeans: "Visitors who click these links see an error page.",
      whyItMatters: "Broken links frustrate visitors and hurt search ranking.",
      impact: "Lost visitors",
      recommendation: "Fix or remove the links.",
      occurrences: n,
      affected: pageIds.map((id, i) => ({ pageId: id, url: urlOf(i), locator: `role=link[name="Old ${i}"]`, evidence: { snippet: `Found on: ${urlOf(i)}`, request: "GET /missing HTTP/1.1" } })),
    },
  ];
  const sections: ReportSection[] = [
    {
      actionId: "links",
      label: "Link checks",
      category: "Functional",
      status: "succeeded",
      method: "Checks every link found on the mapped pages.",
      metrics: [
        { label: "Links checked", value: n * 5 },
        { label: "Broken", value: n, tone: "bad" },
      ],
      findings: linkGroups,
      visuals: [{ kind: "screenshot", title: "Home page", file: "screenshots/home.png" }],
    },
    {
      actionId: "headers",
      label: "Headers & cookies",
      category: "Security",
      status: "succeeded",
      method: "Reads each page's response headers.",
      metrics: [{ label: "Pages checked", value: n }],
      findings: [
        {
          ruleId: "headers:missing-csp",
          severity: "moderate",
          title: "Missing Content-Security-Policy",
          plainTitle: "The site lacks a key browser protection",
          whatItMeans: "Injected scripts could run.",
          whyItMatters: "Makes attacks more damaging.",
          impact: "Security risk",
          recommendation: "Add a CSP header.",
          occurrences: n,
          affected: pageIds.map((id, i) => ({ pageId: id, url: urlOf(i) })),
        },
      ],
      visuals: [{ kind: "table", title: "Header matrix", table: { columns: ["Page", "CSP"], rows: pageIds.map((id) => [id, "missing"]) }, edition: "technical" }],
    },
  ];
  const findingCounts = zero();
  findingCounts.serious = 1;
  findingCounts.moderate = 1;
  return {
    version: 1,
    generatedAt: "2026-12-01T10:00:00.000Z",
    toolVersion: "0.1.0",
    run: {
      runId,
      url: `${base}/?utm=x`,
      finalOrigin: base,
      host: SAMPLE_HOST,
      hostLabel: "production",
      status: "completed",
      startedAt: "2026-12-01T09:58:00.000Z",
      finishedAt: "2026-12-01T09:59:30.000Z",
      durationMs: 90_000,
      headless: true,
      settings: { headless: true, maxPages: 20, maxDepth: 2, delayMs: 0, respectRobots: true },
    },
    safety: {
      attestedAt: "2026-12-01T09:57:00.000Z",
      interactiveMode: "read-only",
      intrusiveAllowed: false,
      optIns: { formSubmissions: false, intrusive: false },
      confirmedHost: null,
      productionNotice: null,
    },
    actions: [
      { id: "discover", label: "Discover pages", category: "Mapping", status: "succeeded", autoIncluded: true, options: {} },
      { id: "links", label: "Link checks", category: "Functional", status: "succeeded", autoIncluded: false, options: {} },
      { id: "headers", label: "Headers & cookies", category: "Security", status: "succeeded", autoIncluded: false, options: {} },
      { id: "smoke", label: "Smoke tests", category: "Functional", status: "succeeded", autoIncluded: false, options: {} },
    ],
    summary: {
      scores: [
        { category: "Functional", score: 80, basis: "share of links that work" },
        { category: "Security", score: 40, basis: "share of header checks passed" },
      ],
      tests: { passed: 2, failed: 1, skipped: 0 },
      findingCounts,
      topIssues: [
        {
          rank: 1,
          ruleId: "links:broken",
          actionId: "links",
          severity: "serious",
          title: "Broken internal link",
          plainTitle: "Some links lead nowhere",
          whatItMeans: "Visitors see an error page.",
          recommendation: "Fix or remove the links.",
          pages: n,
          occurrences: n,
        },
      ],
      narrative: { text: `We checked ${n} pages on ${SAMPLE_HOST}.`, source: "template" },
    },
    siteMap: {
      pages: n,
      sources: { seed: 1, sitemap: 0, link: n - 1 },
      robotsFound: false,
      sitemapUrls: 0,
      notCrawled: {},
      dangerousSkipped: [],
      graphImage: opts.graphImage === false ? null : "report/site-map.png",
      rows: pageIds.map((id, i) => ({ pageId: id, url: urlOf(i), title: `Page ${i}`, status: 200, depth: i ? 1 : 0, foundVia: [i ? "link" : "seed"], findings: 2, forms: 0, screenshot: `screenshots/${id}.png` })),
    },
    sections,
    pages: pageIds.map((id, i) => ({
      pageId: id,
      url: urlOf(i),
      title: `Page ${i}`,
      status: 200,
      screenshot: `screenshots/${id}.png`,
      forms: [],
      findings: [
        { ruleId: "links:broken", actionId: "links", severity: "serious", title: "Broken internal link", plainTitle: "Some links lead nowhere", locator: `role=link[name="Old ${i}"]` },
        { ruleId: "headers:missing-csp", actionId: "headers", severity: "moderate", title: "Missing Content-Security-Policy", plainTitle: "The site lacks a key browser protection" },
      ],
    })),
    methodology: { checks: [{ actionId: "links", label: "Link checks", text: "Requests every link." }], limits: ["Automatic mapping misses pages that need real data."] },
    branding: null,
  };
}

// ---------- run folder ----------
export const INJECTION_TITLE = '=HYPERLINK("http://evil.example","click")';

export function sampleFindings(): Finding[] {
  return [
    {
      id: "f1",
      actionId: "links",
      ruleId: "links:broken",
      severity: "serious",
      title: INJECTION_TITLE,
      description: 'Line one, with "quotes"\nand a second line',
      recommendation: "+1 fix it",
      url: `https://${SAMPLE_HOST}/missing?token=s3cret&x=1`,
      pageId: "home",
      locator: 'role=link[name="Old"]',
      occurrences: 2,
      evidence: { snippet: "@SUM(A1:A2)", value: -5 },
    },
    {
      id: "f2",
      actionId: "links",
      ruleId: "links:redirect-chain",
      severity: "minor",
      title: "-2+3",
      description: "\tleading tab",
      recommendation: "\rleading CR",
      url: `https://${SAMPLE_HOST}/old`,
      pageId: "page-1",
    },
  ];
}

export function sampleRecords(): TestRecord[] {
  return [
    { id: "smoke-home", actionId: "smoke", title: "Home loads", pageId: "home", pageUrl: `https://${SAMPLE_HOST}/`, status: "passed", durationMs: 120, steps: [{ index: 0, op: { op: "goto", url: "/" } as never, title: "Go to /", status: "passed", durationMs: 120 }] },
    { id: "smoke-p1", actionId: "smoke", title: "=cmd|' /C calc'!A0", pageId: "page-1", status: "failed", durationMs: 300, error: "Expected 200, got 500", steps: [{ index: 0, op: { op: "goto", url: "/p1" } as never, title: "Go to /p1", status: "failed", durationMs: 300 }] },
    { id: "smoke-p2", actionId: "smoke", title: "Page 2 loads", status: "skipped", durationMs: 0, steps: [] },
  ];
}

export function runState(runId: string, status: RunState["status"] = "completed"): RunState {
  return {
    version: 2,
    runId,
    url: `https://${SAMPLE_HOST}/`,
    createdAt: "2026-12-01T09:57:00.000Z",
    startedAt: "2026-12-01T09:58:00.000Z",
    ...(status === "running" ? {} : { finishedAt: "2026-12-01T09:59:30.000Z" }),
    status,
    settings: { headless: true, maxPages: 20, maxDepth: 2, delayMs: 0, respectRobots: true },
    safety: {
      host: SAMPLE_HOST,
      hostLabel: "production",
      interactiveMode: "read-only",
      intrusiveAllowed: false,
      optIns: { formSubmissions: false, intrusive: false },
      confirmedHost: null,
      attestedAt: "2026-12-01T09:57:00.000Z",
    },
    actions: [
      { id: "discover", label: "Discover pages", kind: "foundation", risk: "passive", autoIncluded: true, options: {}, status: "succeeded" },
      { id: "links", label: "Link checks", kind: "site", risk: "passive", autoIncluded: false, options: {}, status: "succeeded" },
      { id: "smoke", label: "Smoke tests", kind: "page-collector", risk: "passive", autoIncluded: false, options: {}, status: "succeeded" },
    ],
  };
}

/** A run folder: run.json, graph.json, screenshots, links + smoke results. Returns the run dir. */
export function writeRunFolder(root: string, runId: string, opts: { status?: RunState["status"]; pages?: number } = {}): string {
  const dir = path.join(root, "runs", runId);
  fs.mkdirSync(path.join(dir, "screenshots"), { recursive: true });
  fs.writeFileSync(path.join(dir, "run.json"), JSON.stringify(runState(runId, opts.status), null, 2));
  const n = opts.pages ?? 4;
  const base = `https://${SAMPLE_HOST}`;
  const pages = Array.from({ length: n }, (_, i) => ({
    id: i === 0 ? "home" : `page-${i}`,
    url: i === 0 ? `${base}/` : `${base}/section/page-${i}`,
    title: `Page ${i}`,
    status: i === n - 1 ? 404 : 200,
    depth: i === 0 ? 0 : 1,
    discoveredFrom: i === 0 ? null : "home",
    links: i === 0 ? Array.from({ length: n - 1 }, (_, j) => `${base}/section/page-${j + 1}`) : [`${base}/`],
  }));
  const graph = buildSiteGraph({ runId, seedUrl: `${base}/`, pages });
  fs.writeFileSync(path.join(dir, "graph.json"), JSON.stringify(graph, null, 2));
  const png = makePng(1280, 3000);
  for (const p of pages) fs.writeFileSync(path.join(dir, "screenshots", `${p.id}.png`), png);
  const write = (actionId: string, body: unknown) => {
    fs.mkdirSync(path.join(dir, "actions", actionId), { recursive: true });
    fs.writeFileSync(path.join(dir, "actions", actionId, "result.json"), JSON.stringify(body, null, 2));
  };
  const summary = { metrics: [], findingCounts: zero() };
  write("links", { actionId: "links", summary, findings: sampleFindings(), data: { checkExternal: false, checked: 3, broken: 1, redirects: 1, links: [] } });
  write("smoke", { actionId: "smoke", summary, findings: [], data: { pages: [], tests: [], records: sampleRecords() } });
  return dir;
}

// ---------- parsing outputs ----------
/** Minimal RFC 4180 parser for checking the exports. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\r" && text[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i++;
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function pdfPageCount(pdf: Buffer): number {
  return (pdf.toString("latin1").match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
}

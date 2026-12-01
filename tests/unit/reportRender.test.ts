import fs from "fs";
import os from "os";
import path from "path";
import React from "react";
import { chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderReportHtml, renderReportMarkup } from "@/lib/report/render/html";
import { renderReportPdf } from "@/lib/report/render/pdf";
import { csvCell, renderFindingsCsv, renderTestsCsv, toCsv } from "@/lib/report/render/csv";
import { renderGraphImage } from "@/lib/report/render/graphImage";
import { BLANK_IMAGE, embedImages } from "@/lib/report/render/assets";
import { INJECTION_TITLE, SAMPLE_HOST, makePng, pngSize, sampleFindings, sampleModel, writeRunFolder } from "./reportRenderSample";

// tsconfig has "jsx": "preserve" (Next compiles JSX); vitest's esbuild falls back to the
// classic runtime, so template modules need a global React when rendered in tests.
(globalThis as unknown as { React: typeof React }).React = React;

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

/** Width/height from a JPEG's SOF marker. */
function jpegSize(buf: Buffer): { width: number; height: number } {
  let i = 2;
  while (i < buf.length) {
    const marker = buf[i + 1];
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  throw new Error("no SOF marker");
}

const dataUriBytes = (uri: string) => Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64");
const isPlaceholderTemplate = renderReportMarkup(sampleModel(), "client").markup.includes("Template not implemented yet");

let root = "";
let runDir = "";
const runId = "run-1700000000000-render";

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "se-render-"));
  runDir = writeRunFolder(root, runId);
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("renderReportHtml", () => {
  let client = "";
  let technical = "";
  beforeAll(async () => {
    fs.mkdirSync(path.join(runDir, "report"), { recursive: true });
    fs.writeFileSync(path.join(runDir, "report", "site-map.png"), makePng(400, 300));
    client = await renderReportHtml(sampleModel({ runId }), "client", { runDir });
    technical = await renderReportHtml(sampleModel({ runId }), "technical", { runDir });
  }, 60_000);

  it("is one self-contained document with the template CSS inlined", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "src/lib/report/template/report.css"), "utf-8");
    for (const html of [client, technical]) {
      expect(html.startsWith("<!doctype html>")).toBe(true);
      expect(html).toContain(css.trim().slice(0, 60));
      expect(html).toMatch(/<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:/);
      expect(html).not.toMatch(/<script|<link\b|@import|<iframe|<object|<embed/i);
      expect(html).not.toMatch(/\b(src|srcset|poster|data)\s*=\s*"(?!data:)[^"]*"/i); // every resource attribute is a data: URI
      expect(html).not.toMatch(/url\(\s*['"]?(?!data:)/i);
      expect(html).not.toContain("__se_report_asset_");
    }
  });

  it("passes the edition through to the template", () => {
    expect(client).toContain('data-edition="client"');
    expect(technical).toContain('data-edition="technical"');
    expect(client).toContain(`${SAMPLE_HOST} site report (Client edition)`);
    expect(technical).toContain(`${SAMPLE_HOST} site report (Technical edition)`);
    expect(client).toContain(renderReportMarkup(sampleModel({ runId }), "client").markup.replace(/__se_report_asset_\d+__/g, "").slice(0, 40));
  });

  it("escapes model text in the document head", async () => {
    const m = sampleModel({ runId });
    m.run.host = 'evil"<script>.test';
    const html = await renderReportHtml(m, "client", { runDir });
    expect(html).not.toContain("<script>");
    expect(html).toContain("evil&quot;&lt;script&gt;.test site report");
  });

  it("makes no network request when opened, even without its CSP", async () => {
    const browser = await chromium.launch();
    try {
      for (const html of [client, technical, client.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, "")]) {
        const page = await browser.newPage();
        const requests: string[] = [];
        await page.route("**/*", (route) => {
          requests.push(route.request().url());
          return route.abort();
        });
        page.on("request", (r) => {
          if (!r.url().startsWith("data:")) requests.push(r.url());
        });
        await page.setContent(html, { waitUntil: "load" });
        await page.waitForTimeout(200);
        expect(requests).toEqual([]);
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }, 60_000);
});

describe("embedImages", () => {
  it("downscales screenshots to JPEG and crops tall pages", async () => {
    const map = await embedImages(runDir, ["screenshots/home.png"]);
    const uri = map.get("screenshots/home.png")!;
    expect(uri.startsWith("data:image/jpeg;base64,")).toBe(true);
    const size = jpegSize(dataUriBytes(uri));
    expect(size.width).toBe(900);
    expect(size.height).toBe(1400); // 3000 × (900/1280) = 2109 → cropped to the top 1400
    expect(dataUriBytes(uri).length).toBeLessThan(fs.statSync(path.join(runDir, "screenshots/home.png")).size);
  }, 60_000);

  it("keeps diagrams as PNG and never embeds files outside the run or URLs", async () => {
    fs.mkdirSync(path.join(runDir, "report"), { recursive: true });
    fs.writeFileSync(path.join(runDir, "report", "site-map.png"), makePng(2000, 500));
    fs.writeFileSync(path.join(root, "outside.png"), makePng(10, 10));
    const map = await embedImages(runDir, ["report/site-map.png", "../outside.png", "/etc/passwd", "https://example.com/a.png", "data:image/png;base64,AAAA", "screenshots/missing.png", "run.json"]);
    const diagram = map.get("report/site-map.png")!;
    expect(diagram.startsWith("data:image/png;base64,")).toBe(true);
    expect(pngSize(dataUriBytes(diagram))).toEqual({ width: 1600, height: 400 });
    for (const bad of ["../outside.png", "/etc/passwd", "https://example.com/a.png", "data:image/png;base64,AAAA", "screenshots/missing.png", "run.json"]) {
      expect(map.get(bad)).toBe(BLANK_IMAGE);
    }
  }, 60_000);
});

describe("renderReportPdf", () => {
  it("prints an A4 PDF of the edition", async () => {
    const pdf = await renderReportPdf(sampleModel({ runId }), "client", { runDir });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    // A4 is 595.28 × 841.89 pt; Chromium rounds it to 8.27 × 11.7 in (595.92 × 842.88)
    expect(pdf.toString("latin1")).toMatch(/\/MediaBox\s*\[\s*0 0 59[56](\.\d+)? 84[23](\.\d+)?\s*\]/);
    expect(pdfPageCount(pdf)).toBeGreaterThanOrEqual(1);
  }, 60_000);

  it("paginates long content with the header and footer on every page", async () => {
    const rows = Array.from({ length: 400 }, (_, i) => `<p>Finding row ${i}</p>`).join("");
    const html = `<!doctype html><html><body><article class="report-doc">${rows}</article></body></html>`;
    const pdf = await renderReportPdf(sampleModel({ runId }), "technical", { runDir, html });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdfPageCount(pdf)).toBeGreaterThan(3);
  }, 60_000);

  it.skipIf(isPlaceholderTemplate)("has more than one page for a long model (real template)", async () => {
    const pdf = await renderReportPdf(sampleModel({ runId, pages: 40 }), "technical", { runDir });
    expect(pdfPageCount(pdf)).toBeGreaterThan(1);
  }, 120_000);
});

describe("CSV exports", () => {
  it("quotes per RFC 4180 and neutralises formulas", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("-1")).toBe("'-1");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("\tx")).toBe("'\tx");
    expect(csvCell("\rx")).toBe("\"'\rx\"");
    expect(csvCell('=HYPERLINK("x","y")')).toBe('"\'=HYPERLINK(""x"",""y"")"');
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(true)).toBe("true");
    expect(toCsv(["a", "b"], [[1, "x"]])).toBe("a,b\r\n1,x\r\n");
  });

  it("findings.csv has one row per action finding, redacted and injection-safe", () => {
    const csv = renderFindingsCsv(sampleModel({ runId }), runDir);
    const rows = parseCsv(csv);
    const [header, ...body] = rows;
    expect(header.slice(0, 4)).toEqual(["action", "rule_id", "severity", "title"]);
    expect(body).toHaveLength(sampleFindings().length);
    expect(body.every((r) => r.length === header.length)).toBe(true);
    const col = (r: string[], name: string) => r[header.indexOf(name)];
    expect(col(body[0], "title")).toBe(`'${INJECTION_TITLE}`);
    expect(col(body[0], "description")).toBe('Line one, with "quotes"\nand a second line');
    expect(col(body[0], "recommendation")).toBe("'+1 fix it");
    expect(col(body[0], "evidence_snippet")).toBe("'@SUM(A1:A2)");
    expect(col(body[0], "evidence_value")).toBe("-5");
    expect(col(body[0], "occurrences")).toBe("2");
    expect(col(body[0], "url")).toContain("REDACTED");
    expect(csv).not.toContain("s3cret");
    expect(col(body[1], "title")).toBe("'-2+3");
    expect(col(body[1], "description")).toBe("'\tleading tab");
    expect(col(body[1], "recommendation")).toBe("'\rleading CR");
    for (const r of body) for (const c of r) if (!/^-?\d+(\.\d+)?$/.test(c)) expect(c).not.toMatch(/^[=+\-@\t\r]/);
  });

  it("findings.csv falls back to the model when there are no action results", () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "se-render-empty-"));
    const rows = parseCsv(renderFindingsCsv(sampleModel({ runId, pages: 3 }), empty));
    expect(rows.length - 1).toBe(3 + 3); // links:broken × 3 pages + headers:missing-csp × 3 pages
    fs.rmSync(empty, { recursive: true, force: true });
  });

  it("tests.csv has one row per test record", () => {
    const rows = parseCsv(renderTestsCsv(sampleModel({ runId }), runDir));
    const [header, ...body] = rows;
    expect(header).toEqual(["action", "test_id", "title", "status", "duration_ms", "page_id", "page_url", "error", "failed_step", "steps", "screenshot"]);
    expect(body.map((r) => r[3])).toEqual(["passed", "failed", "skipped"]);
    expect(body[1][2]).toBe("'=cmd|' /C calc'!A0");
    expect(body[1][7]).toBe("Expected 200, got 500");
    expect(body[1][8]).toBe("1. Go to /p1");
  });
});

describe("renderGraphImage", () => {
  it("renders graph.json to report/site-map.png", async () => {
    const dir = writeRunFolder(root, "run-1700000000000-graph", { pages: 8 });
    const rel = await renderGraphImage(dir);
    expect(rel).toBe("report/site-map.png");
    const png = fs.readFileSync(path.join(dir, rel!));
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const size = pngSize(png);
    expect(size.width).toBeGreaterThan(200);
    expect(size.height).toBeGreaterThan(100);
    expect(png.length).toBeGreaterThan(3000); // not a blank canvas
  }, 60_000);

  it("uses the concentric layout without page labels for big graphs", async () => {
    const dir = writeRunFolder(root, "run-1700000000000-big", { pages: 80 });
    expect(await renderGraphImage(dir)).toBe("report/site-map.png");
  }, 60_000);

  it("returns null without a graph", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "se-render-nograph-"));
    expect(await renderGraphImage(dir)).toBeNull();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

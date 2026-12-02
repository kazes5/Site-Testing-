// Helpers for the Phase 3 report acceptance tests: PDF text extraction (no new packages: zlib +
// ToUnicode CMaps, enough for Chromium/Skia PDFs), RFC 4180 CSV parsing, HTML text extraction,
// a tiny PNG encoder for branding logos, secret scanning, and the report route handlers.
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { NextRequest } from "next/server";
import { importAtRuntime, listFiles } from "./helpers";

// ---------------------------------------------------------------- PDF

interface PdfObject {
  num: number;
  dict: string;
  stream: Buffer | null;
}

function parseObjects(pdf: Buffer): Map<number, PdfObject> {
  const s = pdf.toString("latin1");
  const out = new Map<number, PdfObject>();
  const re = /(\d+)\s+0\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const num = Number(m[1]);
    const start = m.index + m[0].length;
    const end = s.indexOf("endobj", start);
    if (end < 0) break;
    let body = s.slice(start, end);
    let stream: Buffer | null = null;
    const si = body.search(/\bstream\r?\n/);
    if (si >= 0) {
      const dict = body.slice(0, si);
      const dataStart = start + si + body.slice(si).match(/^stream\r?\n/)![0].length;
      const lenMatch = dict.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/);
      let dataEnd = lenMatch ? dataStart + Number(lenMatch[1]) : s.indexOf("endstream", dataStart);
      if (dataEnd > end) dataEnd = s.indexOf("endstream", dataStart);
      let raw = pdf.subarray(dataStart, dataEnd);
      if (/\/FlateDecode/.test(dict)) {
        try {
          raw = zlib.inflateSync(raw);
        } catch {
          try {
            raw = zlib.inflateSync(pdf.subarray(dataStart, s.indexOf("endstream", dataStart)));
          } catch {
            raw = Buffer.alloc(0);
          }
        }
      }
      stream = raw;
      body = dict;
      // skip to after this object's endobj (the stream may contain "obj" byte sequences)
      re.lastIndex = Math.max(end, dataEnd) + 6;
    } else {
      re.lastIndex = end + 6;
    }
    out.set(num, { num, dict: body, stream });
  }
  return out;
}

interface CMap {
  bytes: number;
  map: Map<number, string>;
}

function hexToUtf16(hex: string): string {
  let out = "";
  for (let i = 0; i + 4 <= hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
  if (hex.length % 4 === 2) out += String.fromCharCode(parseInt(hex.slice(-2), 16));
  return out;
}

function parseCMap(text: string): CMap {
  const map = new Map<number, string>();
  const cs = text.match(/begincodespacerange\s*<([0-9a-fA-F]+)>/);
  const bytes = cs ? cs[1].length / 2 : 2;
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const p of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) map.set(parseInt(p[1], 16), hexToUtf16(p[2]));
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const p of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]*>|\[[^\]]*\])/g)) {
      const lo = parseInt(p[1], 16);
      const hi = parseInt(p[2], 16);
      if (p[3].startsWith("[")) {
        const items = [...p[3].matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => x[1]);
        for (let c = lo; c <= hi && c - lo < items.length; c++) map.set(c, hexToUtf16(items[c - lo]));
      } else {
        const base = p[3].slice(1, -1);
        const first = hexToUtf16(base);
        for (let c = lo; c <= hi; c++) {
          const off = c - lo;
          map.set(c, first.slice(0, -1) + String.fromCharCode(first.charCodeAt(first.length - 1) + off));
        }
      }
    }
  }
  return { bytes, map };
}

function refOf(dict: string, key: string): number | null {
  const m = dict.match(new RegExp(`/${key}\\s+(\\d+)\\s+0\\s+R`));
  return m ? Number(m[1]) : null;
}

/** "/Name 4 0 R" pairs inside the named sub-dictionary (e.g. Font, XObject) of a resources dict. */
function subDictRefs(resources: string, key: string): Map<string, number> {
  const out = new Map<string, number>();
  const i = resources.search(new RegExp(`/${key}\\s*<<`));
  if (i < 0) return out;
  const start = resources.indexOf("<<", i) + 2;
  let depth = 1;
  let j = start;
  while (j < resources.length && depth > 0) {
    if (resources.startsWith("<<", j)) {
      depth++;
      j += 2;
    } else if (resources.startsWith(">>", j)) {
      depth--;
      j += 2;
    } else j++;
  }
  for (const p of resources.slice(start, j - 2).matchAll(/\/([^\s/<>\[\]()]+)\s+(\d+)\s+0\s+R/g)) out.set(p[1], Number(p[2]));
  return out;
}

function resourcesOf(objs: Map<number, PdfObject>, dict: string): string {
  const ref = refOf(dict, "Resources");
  if (ref !== null) return objs.get(ref)?.dict ?? "";
  const i = dict.indexOf("/Resources");
  return i >= 0 ? dict.slice(i) : "";
}

function decodeLiteral(lit: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < lit.length; i++) {
    const c = lit[i];
    if (c !== "\\") {
      out.push(c.charCodeAt(0) & 0xff);
      continue;
    }
    const n = lit[++i];
    const esc: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12, "(": 40, ")": 41, "\\": 92 };
    if (n in esc) out.push(esc[n]);
    else if (/[0-7]/.test(n)) {
      let oct = n;
      while (oct.length < 3 && /[0-7]/.test(lit[i + 1] ?? "")) oct += lit[++i];
      out.push(parseInt(oct, 8) & 0xff);
    }
  }
  return out;
}

function decodeBytes(bytes: number[], cmap: CMap | undefined): string {
  const width = cmap?.bytes ?? 1;
  let out = "";
  for (let i = 0; i + width <= bytes.length; i += width) {
    let code = 0;
    for (let k = 0; k < width; k++) code = (code << 8) | bytes[i + k];
    out += cmap?.map.get(code) ?? (width === 1 ? String.fromCharCode(code) : "");
  }
  return out;
}

function contentText(objs: Map<number, PdfObject>, content: string, resources: string, cmaps: Map<number, CMap>, depth = 0): string {
  const fonts = subDictRefs(resources, "Font");
  const xobjects = subDictRefs(resources, "XObject");
  const fontCMap = (name: string): CMap | undefined => {
    const ref = fonts.get(name);
    if (ref === undefined) return undefined;
    if (!cmaps.has(ref)) {
      const font = objs.get(ref);
      const tu = font ? refOf(font.dict, "ToUnicode") : null;
      const stream = tu !== null ? objs.get(tu)?.stream : null;
      const cm = stream ? parseCMap(stream.toString("latin1")) : { bytes: /Type0/.test(font?.dict ?? "") ? 2 : 1, map: new Map() };
      cmaps.set(ref, cm);
    }
    return cmaps.get(ref);
  };
  let out = "";
  let cmap: CMap | undefined;
  let lastTmY: number | null = null;
  // tokens: literal strings, hex strings, arrays brackets, names, numbers, operators
  const tok = /\((?:\\[\s\S]|[^\\)])*\)|<[0-9a-fA-F\s]*>|\[|\]|\/[^\s/<>\[\]()]+|-?[\d.]+|[A-Za-z'"*]+/g;
  const stack: string[] = [];
  let inArray = false;
  let arr: string[] = [];
  const show = (t: string) => {
    if (t.startsWith("(")) out += decodeBytes(decodeLiteral(t.slice(1, -1)), cmap);
    else if (t.startsWith("<")) {
      const hex = t.slice(1, -1).replace(/\s/g, "");
      const bytes: number[] = [];
      for (let i = 0; i + 2 <= hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
      out += decodeBytes(bytes, cmap);
    }
  };
  let m: RegExpExecArray | null;
  while ((m = tok.exec(content))) {
    const t = m[0];
    if (t === "[") {
      inArray = true;
      arr = [];
      continue;
    }
    if (t === "]") {
      inArray = false;
      stack.push("__array__");
      continue;
    }
    if (inArray) {
      arr.push(t);
      continue;
    }
    if (/^[A-Za-z'"*]+$/.test(t) && !t.startsWith("/")) {
      switch (t) {
        case "Tf":
          cmap = fontCMap((stack[stack.length - 2] ?? "").replace(/^\//, ""));
          break;
        case "Tj":
          show(stack[stack.length - 1] ?? "");
          break;
        case "'":
        case '"':
          out += "\n";
          show(stack[stack.length - 1] ?? "");
          break;
        case "TJ":
          for (const a of arr) {
            if (/^-?[\d.]+$/.test(a)) {
              if (Number(a) < -200) out += " ";
            } else show(a);
          }
          break;
        case "Td":
        case "TD":
          // same baseline (ty == 0): glyph-by-glyph positioning, keep the run together
          if (Number(stack[stack.length - 1] ?? 0) !== 0) out += "\n";
          break;
        case "T*":
          out += "\n";
          break;
        case "Tm": {
          const y = Number(stack[stack.length - 1] ?? 0);
          if (lastTmY === null || y !== lastTmY) out += "\n";
          lastTmY = y;
          break;
        }
        case "ET":
          break;
        case "Do": {
          const ref = xobjects.get((stack[stack.length - 1] ?? "").replace(/^\//, ""));
          const xo = ref !== undefined ? objs.get(ref) : undefined;
          if (xo?.stream && /\/Subtype\s*\/Form/.test(xo.dict) && depth < 8) {
            out += "\n" + contentText(objs, xo.stream.toString("latin1"), resourcesOf(objs, xo.dict) || resources, cmaps, depth + 1) + "\n";
          }
          break;
        }
      }
      stack.length = 0;
      continue;
    }
    stack.push(t);
  }
  return out;
}

function pageObjects(objs: Map<number, PdfObject>): PdfObject[] {
  return [...objs.values()].filter((o) => /\/Type\s*\/Page(?![s\w])/.test(o.dict)).sort((a, b) => a.num - b.num);
}

export function pdfPageCount(pdf: Buffer): number {
  const objs = parseObjects(pdf);
  const pages = pageObjects(objs).length;
  if (pages > 0) return pages;
  // fallback: /Count of the page tree root
  const counts = [...pdf.toString("latin1").matchAll(/\/Type\s*\/Pages[\s\S]{0,200}?\/Count\s+(\d+)/g)].map((x) => Number(x[1]));
  return counts.length ? Math.max(...counts) : 0;
}

/** Text of every page (in object order), lines separated by "\n". */
export function pdfText(pdf: Buffer): string {
  const objs = parseObjects(pdf);
  const cmaps = new Map<number, CMap>();
  const parts: string[] = [];
  for (const page of pageObjects(objs)) {
    const resources = resourcesOf(objs, page.dict);
    const contents: number[] = [];
    const arr = page.dict.match(/\/Contents\s*\[([^\]]*)\]/);
    if (arr) for (const r of arr[1].matchAll(/(\d+)\s+0\s+R/g)) contents.push(Number(r[1]));
    else {
      const one = refOf(page.dict, "Contents");
      if (one !== null) contents.push(one);
    }
    for (const c of contents) {
      const s = objs.get(c)?.stream;
      if (s) parts.push(contentText(objs, s.toString("latin1"), resources, cmaps));
    }
  }
  return parts.join("\n");
}

/** Text with every whitespace removed (for "must not contain" checks that survive line breaks inside a token). */
export function compact(text: string): string {
  return text.replace(/\s+/g, "");
}

// ---------------------------------------------------------------- HTML

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (all, e: string) => {
    if (e.startsWith("#x")) return String.fromCodePoint(parseInt(e.slice(2), 16));
    if (e.startsWith("#")) return String.fromCodePoint(parseInt(e.slice(1), 10));
    return ENTITIES[e] ?? all;
  });
}

/** Markup without <style>/<script> blocks and comments (attributes kept), entities decoded. */
export function markupWithoutStyles(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<style\b[\s\S]*?<\/style>/gi, "")
      .replace(/<script\b[\s\S]*?<\/script>/gi, "")
  );
}

/** Visible text: tags removed, entities decoded, whitespace collapsed. */
export function htmlText(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
      .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();
}

// ---------------------------------------------------------------- CSV (RFC 4180)

/**
 * Strict RFC 4180 parser: fields separated by commas, records by CRLF (LF accepted), fields
 * containing comma / quote / CR / LF must be quoted, quotes doubled inside quoted fields.
 * Throws on a stray quote inside an unquoted field or an unterminated quoted field.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let i = 0;
  let quoted = false;
  let fieldStarted = false;
  const s = text.replace(/^﻿/, "");
  const endField = () => {
    row.push(field);
    field = "";
    quoted = false;
    fieldStarted = false;
  };
  while (i < s.length) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        // after a closing quote only a separator or line end may follow
        if (i < s.length && s[i] !== "," && s[i] !== "\r" && s[i] !== "\n") throw new Error(`CSV: text after closing quote at ${i}`);
        continue;
      }
      field += c;
      i++;
      continue;
    }
    if (c === '"') {
      if (fieldStarted || field.length > 0) throw new Error(`CSV: stray quote in unquoted field at ${i}`);
      quoted = true;
      fieldStarted = true;
      i++;
      continue;
    }
    if (c === ",") {
      endField();
      i++;
      continue;
    }
    if (c === "\r" || c === "\n") {
      endField();
      rows.push(row);
      row = [];
      i += c === "\r" && s[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += c;
    fieldStarted = true;
    i++;
  }
  if (quoted) throw new Error("CSV: unterminated quoted field");
  if (field.length > 0 || row.length > 0) {
    endField();
    rows.push(row);
  }
  return rows;
}

/** Cells a spreadsheet would evaluate as a formula (OWASP CSV injection). */
export const FORMULA_START = /^[=+\-@\t\r]/;

// ---------------------------------------------------------------- PNG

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

/** A valid RGB PNG. noise = random pixels (incompressible, so the file is about w*h*3 bytes). */
export function makePng(width: number, height: number, opts: { noise?: boolean; rgb?: [number, number, number] } = {}): Buffer {
  const [r, g, b] = opts.rgb ?? [200, 40, 40];
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const o = y * (width * 3 + 1) + 1 + x * 3;
      if (opts.noise) {
        raw[o] = Math.floor(Math.random() * 256);
        raw[o + 1] = Math.floor(Math.random() * 256);
        raw[o + 2] = Math.floor(Math.random() * 256);
      } else {
        raw[o] = r;
        raw[o + 1] = g;
        raw[o + 2] = b;
      }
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
    chunk("IDAT", zlib.deflateSync(raw, { level: opts.noise ? 0 : 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export const pngDataUrl = (png: Buffer) => `data:image/png;base64,${png.toString("base64")}`;

// ---------------------------------------------------------------- secrets

/** Fixture cookie value set by /qa/ (sid=abc123). */
export const COOKIE_VALUE = "abc123";

/**
 * Header-shaped secrets: an Authorization / Cookie / Set-Cookie header (or JSON key) followed by
 * a value that isn't a redaction marker. `cookie:sid` (the headers action's locator for the sid
 * cookie, a name not a value) does not match: a header value has "name=value".
 */
export function headerSecretHits(text: string): string[] {
  const hits: string[] = [];
  const res = [
    /\bauthorization["']?\s*[:=]\s*["']?(?!\[redacted\]|redacted|\*{3})(bearer|basic|token)\s+[A-Za-z0-9._~+/=-]{6,}/gi,
    /\b(?:set-)?cookie["']?\s*:\s*["']?(?!\[redacted\]|redacted)[A-Za-z0-9_.-]+=(?!\[redacted\]|redacted)[^;\s"',]{3,}/gi,
    /\bbearer\s+(?!\[redacted\])[A-Za-z0-9._~+/-]{16,}/gi,
  ];
  for (const re of res) for (const m of text.matchAll(re)) hits.push(m[0]);
  return hits;
}

/** Every file under <runDir>/report as text (PDFs as extracted text; images skipped). */
export function reportFileTexts(runDir: string): { file: string; text: string }[] {
  const dir = path.join(runDir, "report");
  return listFiles(dir)
    .filter((f) => !/\.(png|jpe?g|gif|webp)$/i.test(f))
    .map((file) => {
      const buf = fs.readFileSync(path.join(dir, file));
      return { file, text: file.endsWith(".pdf") ? pdfText(buf) + "\n" + buf.toString("latin1") : buf.toString("utf-8") };
    });
}

// ---------------------------------------------------------------- report API (route handlers)

export type RouteCtx = { params: { runId: string } };
export interface ReportRoute {
  GET: (req: NextRequest, ctx: RouteCtx) => Promise<Response>;
  POST: (req: NextRequest, ctx: RouteCtx) => Promise<Response>;
}
export interface BrandingRoute {
  GET: (req: NextRequest, ctx: RouteCtx) => Promise<Response>;
  PUT: (req: NextRequest, ctx: RouteCtx) => Promise<Response>;
}

export const reportRoute = () => importAtRuntime<ReportRoute>("src/app/api/runs/[runId]/report/route.ts");
export const brandingRoute = () => importAtRuntime<BrandingRoute>("src/app/api/runs/[runId]/report/branding/route.ts");

const BASE = "http://localhost:3203";

export function reportRequest(runId: string, query: Record<string, string> = {}, init: { method?: string; body?: string } = {}): NextRequest {
  const qs = new URLSearchParams(query).toString();
  return new NextRequest(`${BASE}/api/runs/${runId}/report${qs ? `?${qs}` : ""}`, {
    method: init.method ?? "GET",
    ...(init.body !== undefined ? { body: init.body, headers: { "content-type": "application/json" } } : {}),
  });
}

export function brandingRequest(runId: string, method: "GET" | "PUT", body?: unknown): NextRequest {
  return new NextRequest(`${BASE}/api/runs/${runId}/report/branding`, {
    method,
    ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json" } } : {}),
  });
}

/** GET /api/runs/<id>/report?format=…&edition=… → status, headers, body bytes. */
export async function getReport(
  runId: string,
  format: string,
  edition?: "client" | "technical",
  extra: Record<string, string> = {}
): Promise<{ status: number; type: string; disposition: string; body: Buffer; text: string }> {
  const route = await reportRoute();
  const res = await route.GET(reportRequest(runId, { format, ...(edition ? { edition } : {}), ...extra }), { params: { runId } });
  const body = Buffer.from(await res.arrayBuffer());
  return {
    status: res.status,
    type: res.headers.get("content-type") ?? "",
    disposition: res.headers.get("content-disposition") ?? "",
    body,
    text: body.toString("utf-8"),
  };
}

/** Top-issue ranking (lead decision): severity first (0 = most severe), then pages affected, then occurrences; info is never a top issue. */
export const SEVERITY_RANK: Record<string, number> = { critical: 0, serious: 1, moderate: 2, minor: 3, info: 4 };

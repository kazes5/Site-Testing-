// Shared helpers for the Phase 6 security actions (auth-checks, idor, injection, rate-limits).
// Everything here is pure or works on Playwright request contexts; nothing writes response
// bodies or cookie values anywhere.
import crypto from "crypto";
import type { APIRequestContext } from "playwright";
import type { FlowsData } from "../actions/results";
import type { ActionContext } from "../actions/types";
import type { StorageState } from "../auth/store";
import { readSitemap, runOrigins } from "../flows/session";
import { REDACTED } from "../safety/redact";

export const SECURITY_USER_AGENT = "Mozilla/5.0 (compatible; SiteExplorer/2.0; security checks)";

/**
 * Defence in depth for intrusive actions: the safety gate (createRun) already refuses a run
 * with intrusive actions unless the per-run opt-in is ticked and the hostname typed. An
 * intrusive action still checks the decision itself before sending anything, so it can
 * never run from a context that skipped the gate.
 */
export function assertIntrusiveAllowed(ctx: Pick<ActionContext, "safety" | "url">): void {
  const s = ctx.safety;
  if (!s?.intrusiveAllowed || !s.optIns?.intrusive || !s.confirmedHost) {
    throw new Error("Intrusive tests were not confirmed for this run (tick the intrusive opt-in and type the hostname)");
  }
  if (new URL(ctx.url).hostname.toLowerCase() !== s.confirmedHost) {
    throw new Error(`The confirmed hostname (${s.confirmedHost}) does not match the run's site`);
  }
}

/** First line of an error message: Playwright appends call logs (which can list request headers). */
export function errLine(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).split("\n")[0].slice(0, 200);
}

/** Replaces every cookie / localStorage value of the given sessions found in a text. */
export function makeScrubber(states: (StorageState | undefined)[]): (text: string) => string {
  const secrets = states
    .flatMap((s) => [...(s?.cookies ?? []).map((c) => c.value), ...(s?.origins ?? []).flatMap((o) => o.localStorage.map((l) => l.value))])
    .filter((v) => v && v.length >= 4)
    .sort((a, b) => b.length - a.length);
  return (text: string) => secrets.reduce((t, v) => t.split(v).join(REDACTED), text);
}

export function shortHash(s: string, n = 10): string {
  return crypto.createHash("sha1").update(s).digest("hex").slice(0, n);
}

/** The run's same-origin set (seed origin and its redirect target). */
export function originSet(ctx: Pick<ActionContext, "url" | "runDir">): Set<string> {
  return new Set(runOrigins(ctx));
}

export function sameOrigin(url: string, origins: Set<string>): boolean {
  try {
    return origins.has(new URL(url).origin);
  } catch {
    return false;
  }
}

/** Strips the fragment; keeps the query. */
export function canonicalUrl(url: string): string {
  const u = new URL(url);
  u.hash = "";
  return u.toString();
}

const LOGIN_PATH = /(^|[\/_-])(log-?in|sign-?in|auth|session|sso)([\/_.?-]|$)/i;

/** A URL that looks like a login page (used to recognise "redirected to login"). */
export function looksLikeLoginUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return LOGIN_PATH.test(u.pathname) || /[?&](return|redirect|next|continue)(_?url|to)?=/i.test(u.search);
  } catch {
    return false;
  }
}

/** An HTML body showing a login form (a password field). */
export function hasPasswordField(body: string): boolean {
  return /<input\b[^>]*type\s*=\s*["']?password/i.test(body);
}

// ---------- object URLs (IDOR candidates) ----------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OBJECT_ID = /^(\d{1,19}|[0-9a-f]{24})$/i; // numeric ids and 24-hex (Mongo-style) ids

function isId(v: string): boolean {
  return UUID.test(v) || OBJECT_ID.test(v);
}

/** True when the path or a query value holds a numeric or uuid object id. */
export function isObjectUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.pathname.split("/").some((seg) => seg && isId(decodeURIComponentSafe(seg)))) return true;
  return Array.from(u.searchParams.values()).some((v) => isId(v));
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// ---------- URLs seen while logged in ----------

export interface SeenUrl {
  url: string;
  kind: "page" | "api";
  status: number | null; // status seen while logged in (null when not known)
  source: "crawl" | "flows" | "xhr";
}

/** Pages from the crawl (final URL, status) and GET network calls from flows, same-origin only. */
export function seenUrls(ctx: Pick<ActionContext, "url" | "runDir" | "artifact">): SeenUrl[] {
  const origins = originSet(ctx);
  const out = new Map<string, SeenUrl>();
  const sitemap = readSitemap(ctx.runDir);
  for (const p of sitemap?.pages ?? []) {
    const url = canonicalUrl(p.finalUrl ?? p.url);
    if (!sameOrigin(url, origins) || out.has(url)) continue;
    out.set(url, { url, kind: "page", status: p.status || null, source: "crawl" });
  }
  const flows = ctx.artifact<FlowsData>("flows");
  for (const e of flows?.edges ?? []) {
    for (const n of e.network) {
      if (n.method.toUpperCase() !== "GET" || n.blocked || n.url.includes(REDACTED)) continue;
      let url: string;
      try {
        url = canonicalUrl(n.url);
      } catch {
        continue;
      }
      if (!sameOrigin(url, origins) || out.has(url)) continue;
      out.set(url, { url, kind: "api", status: n.status, source: "flows" });
    }
  }
  return Array.from(out.values());
}

// ---------- responses ----------

export interface Fetched {
  status: number | null;
  location: string | null; // absolute redirect target (3xx)
  headers: Record<string, string>;
  body: string; // first 512 KB, never persisted
  ms: number;
  error?: string;
}

const MAX_BODY = 512 * 1024;

/** One request without following redirects. Counts as exactly one request sent. */
export async function fetchOnce(
  api: APIRequestContext,
  url: string,
  init: { method?: "GET" | "POST"; form?: Record<string, string>; timeoutMs?: number } = {}
): Promise<Fetched> {
  const started = Date.now();
  try {
    const res = await api.fetch(url, {
      method: init.method ?? "GET",
      maxRedirects: 0,
      failOnStatusCode: false,
      timeout: init.timeoutMs ?? 15_000,
      ...(init.form ? { form: init.form } : {}),
    });
    const headers = res.headers();
    const buf = await res.body().catch(() => Buffer.alloc(0));
    const loc = headers["location"];
    let location: string | null = null;
    if (loc) {
      try {
        location = new URL(loc, url).toString();
      } catch {
        location = null;
      }
    }
    return { status: res.status(), location, headers, body: buf.subarray(0, MAX_BODY).toString("utf-8"), ms: Date.now() - started };
  } catch (err) {
    return { status: null, location: null, headers: {}, body: "", ms: Date.now() - started, error: errLine(err) };
  }
}

export function isRedirect(status: number | null): boolean {
  return status !== null && status >= 300 && status < 400;
}

export function is2xx(status: number | null): boolean {
  return status !== null && status >= 200 && status < 300;
}

/** Visible text of an HTML/JSON body, lower-cased and whitespace-collapsed (for comparisons). */
export function normalizeContent(body: string): string {
  return body
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Jaccard similarity of the word sets of two normalised bodies (1 = same words). */
export function contentSimilarity(a: string, b: string): number {
  const na = normalizeContent(a);
  const nb = normalizeContent(b);
  if (na === nb) return 1;
  const wa = new Set(na.split(" ").filter(Boolean));
  const wb = new Set(nb.split(" ").filter(Boolean));
  if (!wa.size || !wb.size) return 0;
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter++;
  return inter / (wa.size + wb.size - inter);
}


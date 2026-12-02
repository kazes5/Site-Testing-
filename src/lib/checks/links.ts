import type { APIRequestContext, APIResponse } from "playwright";
import type { PageRecord } from "../types";

// Link checking helpers for the `links` action: URL normalisation, a manual redirect
// follower (so every hop is recorded), HEAD with GET fallback, and a small worker pool with
// a global concurrency cap and at most one request in flight per external host.

export const IGNORED_SCHEMES = /^(mailto|tel|javascript|data|sms|ftp|file|blob|about):/i;
const MAX_HOPS = 10;

/** Same normalisation as the crawler (no fragment, no trailing slash), so keys line up with sitemap.json. */
export function normalizeLink(raw: string, base?: string): string | null {
  if (!raw || IGNORED_SCHEMES.test(raw.trim())) return null;
  let u: URL;
  try {
    u = base ? new URL(raw, base) : new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  u.hash = "";
  if (u.pathname.length > 1 && u.pathname.endsWith("/")) u.pathname = u.pathname.slice(0, -1);
  return u.toString();
}

/** A link that only jumps within the page it is on (#top, or the page's own URL plus a fragment). */
export function isFragmentOnly(href: string, pageUrl: string): boolean {
  try {
    const target = new URL(href, pageUrl);
    if (!target.hash) return false;
    const page = new URL(pageUrl);
    return normalizeLink(target.toString()) === normalizeLink(page.toString());
  } catch {
    return false;
  }
}

/**
 * True when the crawl loaded the page's own URL with a 2xx and ended on the same URL, so
 * there is no redirect chain to discover. PageRecord.finalUrl is set (Phase 3) only when the
 * page ended somewhere else; both sides are compared after the crawler's normalisation.
 */
export function loadedWithoutRedirect(page: Pick<PageRecord, "url" | "finalUrl" | "status">): boolean {
  if (page.status < 200 || page.status >= 300) return false;
  return !page.finalUrl || normalizeLink(page.finalUrl) === normalizeLink(page.url);
}

export interface UrlCheckResult {
  status: number | null;
  error?: string;
  redirectChain: string[]; // every URL that answered with a redirect, in order
  finalUrl: string | null;
  method: "HEAD" | "GET";
}

/** True when any step of url → redirects → final goes from https to http. */
export function hasHttpsDowngrade(url: string, redirectChain: string[], finalUrl: string | null): boolean {
  const seq = [url, ...redirectChain.slice(redirectChain[0] === url ? 1 : 0), ...(finalUrl ? [finalUrl] : [])];
  for (let i = 0; i < seq.length - 1; i++) {
    if (seq[i].startsWith("https:") && seq[i + 1].startsWith("http:")) return true;
  }
  return false;
}

const FALLBACK_TO_GET = new Set([403, 405, 501]);

async function fetchOnce(
  api: APIRequestContext,
  url: string,
  method: "HEAD" | "GET",
  timeoutMs: number
): Promise<{ status: number; location: string | null }> {
  let res: APIResponse | null = null;
  try {
    res = await api.fetch(url, { method, maxRedirects: 0, timeout: timeoutMs, failOnStatusCode: false });
    return { status: res.status(), location: res.headers()["location"] ?? null };
  } finally {
    await res?.dispose().catch(() => undefined);
  }
}

function describeError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.split("\n")[0].replace(/^apiRequestContext\.fetch:\s*/, "").slice(0, 200);
}

/**
 * Requests `url` without automatic redirects and follows Location headers by hand, so the
 * whole chain is known. HEAD first; GET when the server refuses HEAD (403/405/501) or the
 * HEAD request itself fails.
 */
export async function checkUrl(api: APIRequestContext, url: string, timeoutMs: number): Promise<UrlCheckResult> {
  const chain: string[] = [];
  let current = url;
  let method: "HEAD" | "GET" = "HEAD";
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    let r: { status: number; location: string | null };
    try {
      r = await fetchOnce(api, current, method, timeoutMs);
      if (method === "HEAD" && FALLBACK_TO_GET.has(r.status)) {
        method = "GET";
        r = await fetchOnce(api, current, method, timeoutMs);
      }
    } catch (err) {
      if (method === "HEAD") {
        method = "GET";
        try {
          r = await fetchOnce(api, current, method, timeoutMs);
        } catch (err2) {
          return { status: null, error: describeError(err2), redirectChain: chain, finalUrl: null, method };
        }
      } else {
        return { status: null, error: describeError(err), redirectChain: chain, finalUrl: null, method };
      }
    }
    if (r.status >= 300 && r.status < 400 && r.location) {
      let next: string;
      try {
        next = new URL(r.location, current).toString();
      } catch {
        return { status: r.status, error: `invalid Location header "${r.location}"`, redirectChain: chain, finalUrl: current, method };
      }
      chain.push(current);
      if (chain.includes(next)) {
        return { status: null, error: "redirect loop", redirectChain: chain, finalUrl: next, method };
      }
      current = next;
      continue;
    }
    return { status: r.status, redirectChain: chain, finalUrl: current, method };
  }
  return { status: null, error: `more than ${MAX_HOPS} redirects`, redirectChain: chain, finalUrl: current, method };
}

/**
 * Runs `worker` over `items` with at most `concurrency` in flight and at most one in flight
 * per key returned by `exclusiveKey` (null = no per-key limit).
 */
export async function runPool<T>(
  items: T[],
  opts: { concurrency: number; exclusiveKey: (item: T) => string | null; signal?: AbortSignal },
  worker: (item: T) => Promise<void>
): Promise<void> {
  const pending = [...items];
  const busy = new Set<string>();
  let active = 0;
  return new Promise<void>((resolve, reject) => {
    let failed = false;
    const pump = () => {
      if (failed) return;
      if (opts.signal?.aborted) pending.length = 0;
      if (pending.length === 0 && active === 0) return resolve();
      while (active < opts.concurrency) {
        const idx = pending.findIndex((it) => {
          const k = opts.exclusiveKey(it);
          return k === null || !busy.has(k);
        });
        if (idx < 0) break;
        const [item] = pending.splice(idx, 1);
        const key = opts.exclusiveKey(item);
        if (key !== null) busy.add(key);
        active++;
        worker(item)
          .then(
            () => undefined,
            (err) => {
              failed = true;
              reject(err);
            }
          )
          .finally(() => {
            active--;
            if (key !== null) busy.delete(key);
            pump();
          });
      }
    };
    pump();
  });
}

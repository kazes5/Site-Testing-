import type { BrowserContext, BrowserContextOptions, Page, Request, Route } from "playwright";
import { redactUrl } from "./redact";

// Service workers can issue requests that context.route() never sees, which would let a
// mutating request slip past the guard. Every guarded context must be created with these.
export const GUARDED_CONTEXT_OPTIONS: Pick<BrowserContextOptions, "serviceWorkers"> = { serviceWorkers: "block" };

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface RequestInfo {
  method: string;
  url: string; // redacted
  reason?: string;
}

export interface RequestGuardOptions {
  mode: "read-only" | "full";
  origins: string[]; // same-origin set, e.g. the seed origin and its redirect target
  onBlocked?(info: RequestInfo): void;
  onAllowedMutation?(info: RequestInfo): void;
}

/**
 * Mutating-request guard (PLAN.md §6.4), used by interactive actions:
 * - GET/HEAD/OPTIONS always pass;
 * - off-origin mutating requests (payments, third-party writes, beacons) are always aborted;
 * - in read-only mode every same-origin mutating request is aborted too;
 * - in full mode a same-origin mutating request passes only while the caller is inside
 *   allowSubmissions(), i.e. during a form submit the dangerous-action guard approved.
 * Passive page loads (the crawl) are not guarded: their background POSTs are what any
 * visitor's browser sends.
 */
export class RequestGuard {
  private submitDepth = 0;
  private readonly origins: Set<string>;
  readonly blocked: RequestInfo[] = [];
  readonly allowedMutations: RequestInfo[] = [];

  constructor(private readonly opts: RequestGuardOptions) {
    this.origins = new Set(opts.origins.map((o) => new URL(o).origin));
  }

  decide(method: string, url: string): { allow: boolean; reason?: string } {
    const m = method.toUpperCase();
    if (SAFE_METHODS.has(m)) return { allow: true };
    let origin: string;
    try {
      origin = new URL(url).origin;
    } catch {
      return { allow: false, reason: "unparseable URL" };
    }
    if (!this.origins.has(origin)) return { allow: false, reason: "off-origin mutating request" };
    if (this.opts.mode === "read-only") return { allow: false, reason: "read-only mode (production host)" };
    if (this.submitDepth === 0) return { allow: false, reason: "mutating request outside an approved submission" };
    return { allow: true };
  }

  async install(target: BrowserContext | Page): Promise<void> {
    await target.route("**/*", (route: Route, request: Request) => this.handle(route, request));
  }

  async allowSubmissions<T>(fn: () => Promise<T>): Promise<T> {
    this.submitDepth++;
    try {
      return await fn();
    } finally {
      this.submitDepth--;
    }
  }

  get mutatingRequestsSent(): number {
    return this.allowedMutations.length;
  }

  private async handle(route: Route, request: Request): Promise<void> {
    const method = request.method();
    const verdict = this.decide(method, request.url());
    if (verdict.allow) {
      if (!SAFE_METHODS.has(method.toUpperCase())) {
        const info = { method, url: redactUrl(request.url()) };
        this.allowedMutations.push(info);
        this.opts.onAllowedMutation?.(info);
      }
      await route.continue();
      return;
    }
    const info = { method, url: redactUrl(request.url()), reason: verdict.reason };
    this.blocked.push(info);
    this.opts.onBlocked?.(info);
    await route.abort("blockedbyclient");
  }
}

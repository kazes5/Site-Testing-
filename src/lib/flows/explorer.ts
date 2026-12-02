// Flow explorer (PLAN.md §5.2, kept simple): from every crawled page, click the candidate
// buttons, tabs and not-yet-crawled links, and record what happened as a state graph:
// URL change → page state, newly visible dialog → modal state, changed DOM signature → state.
// Safety: every candidate goes through the dangerous-action guard first (matches become
// skipped-dangerous edges), the caller installs a RequestGuard on the context, and forms are
// only submitted in full mode, inside allowSubmissions().
import fs from "fs";
import path from "path";
import type { Page, Request } from "playwright";
import type { FlowEdge, FlowState } from "../actions/results";
import type { ExtractData, FormRecord } from "../extract/types";
import { caseValues, displayValue, validCase } from "../forms/cases";
import { fillFields } from "../forms/runner";
import type { DangerousActionGuard } from "../safety/guard";
import { redactUrl } from "../safety/redact";
import type { RequestGuard } from "../safety/requestGuard";
import { Candidate, candidateKey, hashSignature, snapshot, UiSnapshot } from "./dom";

export interface FlowsOptions {
  maxStates: number;
  maxActionsPerState: number;
  maxDepth: number;
  timeBudgetSec: number;
}

export const DEFAULT_FLOWS_OPTIONS: FlowsOptions = { maxStates: 40, maxActionsPerState: 15, maxDepth: 2, timeBudgetSec: 180 };

export interface CrawledPage {
  id: string;
  url: string;
  finalUrl?: string;
  title: string;
}

/** How to get back to a state: open `url` in a fresh page, then click `clicks` in order. */
export interface Replay {
  url: string;
  clicks: string[];
}

/** Explorer-internal state (FlowState plus what is needed to restore and expand it). */
export interface ExplorerState extends FlowState {
  depth: number;
  replay: Replay;
  /** Candidate keys of the state it was reached from: those were already tried there. */
  parentKeys: Set<string>;
  /** Extra (additive) FlowState fields. */
  marker?: string; // locator of an element that only exists in this state (flow-tests expectation)
  pageId: string; // the crawled page (or click-reached page) this state belongs to
  foundVia: "crawl" | "flow";
}

export interface ExploreInput {
  runId: string;
  runDir: string;
  pages: CrawledPage[];
  extract?: ExtractData;
  mode: "read-only" | "full";
  guard: DangerousActionGuard;
  requestGuard: RequestGuard;
  newPage(): Promise<Page>;
  options: FlowsOptions;
  signal?: AbortSignal;
  onSkippedDangerous?(c: Candidate, matched: string): void;
  onEdge?(e: FlowEdge): void;
  onPageError?(state: ExplorerState, c: Candidate, message: string): void;
  log?(level: "info" | "warn", message: string): void;
}

export interface ExploreResult {
  states: ExplorerState[];
  edges: FlowEdge[];
  timedOut: boolean;
}

function stripHash(url: string): string {
  return url.split("#")[0];
}

export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    if (u.pathname.length > 1 && u.pathname.endsWith("/")) u.pathname = u.pathname.slice(0, -1);
    return u.toString();
  } catch {
    return url;
  }
}

function slug(url: string): string {
  try {
    const p = new URL(url).pathname.replace(/^\/|\/$/g, "").replace(/[^a-zA-Z0-9]+/g, "-");
    return (p || "home").slice(0, 60);
  } catch {
    return "page";
  }
}

async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(350);
  await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => undefined);
  await page.waitForLoadState("networkidle", { timeout: 2000 }).catch(() => undefined);
}

async function restore(page: Page, replay: Replay): Promise<void> {
  await page.goto(replay.url, { waitUntil: "domcontentloaded", timeout: 20_000 });
  await settle(page);
  for (const locator of replay.clicks) {
    await page.locator(locator).first().click({ timeout: 4000 });
    await settle(page);
  }
}

/** The first candidate locator present after but not before: proof that a state is showing. */
function newMarker(before: UiSnapshot, after: UiSnapshot): string | undefined {
  const old = new Set(before.candidates.map((c) => c.locator));
  return after.candidates.find((c) => !old.has(c.locator))?.locator;
}

export async function explore(input: ExploreInput): Promise<ExploreResult> {
  const { options: opts, guard, mode } = input;
  const deadline = Date.now() + opts.timeBudgetSec * 1000;
  const states = new Map<string, ExplorerState>();
  const byKey = new Map<string, string>(); // page URL or ui|url|signature → state id
  const edges: FlowEdge[] = [];
  const queue: string[] = [];
  const triedGlobal = new Set<string>();
  const usedIds = new Set<string>();
  let edgeSeq = 0;
  let timedOut = false;

  const globalLabels = new Set<string>();
  for (const p of Object.values(input.extract?.pages ?? {})) {
    for (const e of p.elements) if (e.global) globalLabels.add(`${e.kind === "link" ? "link" : "button"}|${e.label ?? ""}`);
  }
  const crawled = new Set<string>();
  for (const p of input.pages) {
    crawled.add(normalizeUrl(p.url));
    if (p.finalUrl) crawled.add(normalizeUrl(p.finalUrl));
  }
  const origin = input.pages[0] ? new URL(input.pages[0].finalUrl ?? input.pages[0].url).origin : "";

  const addEdge = (e: Omit<FlowEdge, "id">) => {
    const edge: FlowEdge = { id: `fe${++edgeSeq}`, ...e };
    edges.push(edge);
    input.onEdge?.(edge);
    return edge;
  };

  const uniqueId = (base: string) => {
    let id = base;
    for (let i = 2; usedIds.has(id) || states.has(id); i++) id = `${base}-${i}`;
    usedIds.add(id);
    return id;
  };

  // 1. Seed with crawled pages, one state per final URL (the start URL often redirects to a
  // page that was also crawled under its own URL). Pages whose URL is final come first.
  const seeds = [...input.pages].sort((a, b) => Number(!!a.finalUrl && a.finalUrl !== a.url) - Number(!!b.finalUrl && b.finalUrl !== b.url));
  for (const p of seeds) {
    const url = normalizeUrl(p.finalUrl ?? p.url);
    if (byKey.has(url)) continue;
    usedIds.add(p.id);
    const s: ExplorerState = {
      id: p.id,
      kind: "page",
      url: redactUrl(url),
      title: p.title,
      domSignature: "",
      depth: 0,
      replay: { url, clicks: [] },
      parentKeys: new Set(),
      pageId: p.id,
      foundVia: "crawl",
    };
    states.set(s.id, s);
    byKey.set(url, s.id);
    queue.push(s.id);
  }

  const screenshotsDir = path.join(input.runDir, "flows");

  while (queue.length) {
    if (input.signal?.aborted) throw new Error("Run cancelled");
    if (Date.now() > deadline) {
      timedOut = true;
      input.log?.("warn", `Time budget of ${opts.timeBudgetSec}s reached; ${queue.length} state(s) not explored`);
      break;
    }
    const state = states.get(queue.shift()!)!;
    let page = await input.newPage();
    try {
      try {
        await restore(page, state.replay);
      } catch (err) {
        input.log?.("warn", `Could not restore state ${state.id}: ${(err instanceof Error ? err.message : String(err)).split("\n")[0]}`);
        continue;
      }
      const base = await snapshot(page);
      if (!state.domSignature) state.domSignature = base.signature;
      if (!state.title) state.title = base.title;
      if (state.kind !== "page" && !state.screenshot) {
        fs.mkdirSync(screenshotsDir, { recursive: true });
        const file = `${state.id.replace(/[^A-Za-z0-9_.-]+/g, "_")}.png`;
        await page.screenshot({ path: path.join(screenshotsDir, file) }).catch(() => undefined);
        state.screenshot = `flows/${file}`;
      }

      // 2. Candidates: skip links to pages the crawl already mapped, off-site links, anchors,
      // anything the parent state already offered, and global (nav/footer) elements tried before.
      const candidates = base.candidates.filter((c) => {
        const key = candidateKey(c);
        if (state.parentKeys.has(key)) return false;
        if (c.href) {
          let u: URL;
          try {
            u = new URL(c.href);
          } catch {
            return false;
          }
          if (!/^https?:$/.test(u.protocol) || u.origin !== origin) return false;
          if (stripHash(c.href) === stripHash(base.url)) return false;
          if (crawled.has(normalizeUrl(c.href)) || byKey.has(normalizeUrl(c.href))) return false;
        }
        if (globalLabels.has(`${c.role === "link" ? "link" : "button"}|${c.label ?? ""}`)) {
          if (triedGlobal.has(key)) return false;
          triedGlobal.add(key);
        }
        return true;
      });
      const ownKeys = new Set([...state.parentKeys, ...base.candidates.map(candidateKey)]);

      let dirty = false;
      for (let i = 0; i < candidates.length; i++) {
        if (input.signal?.aborted) throw new Error("Run cancelled");
        const c = candidates[i];
        const common = { from: state.id, kind: c.kind, label: c.label, locator: c.locator, urlChanged: false, modalOpened: false, domChanged: false, network: [] as FlowEdge["network"] };

        // The dangerous-action guard comes before anything else, for every candidate.
        const verdict = guard.check({ label: c.label, href: c.href ?? null, formAction: c.formAction ?? null, locator: c.locator });
        if (verdict.dangerous) {
          input.onSkippedDangerous?.(c, verdict.matched ?? "denylist");
          addEdge({ ...common, to: null, status: "skipped-dangerous", note: `matches the dangerous-action list (${verdict.matched})` });
          continue;
        }
        if (i >= opts.maxActionsPerState) {
          addEdge({ ...common, to: null, status: "skipped-limit", note: `more than ${opts.maxActionsPerState} actions on this state (option maxActionsPerState)` });
          continue;
        }
        if (Date.now() > deadline) {
          addEdge({ ...common, to: null, status: "skipped-limit", note: "time budget reached" });
          continue;
        }
        let form: FormRecord | undefined;
        if (c.kind === "submit") {
          if (mode !== "full") {
            addEdge({ ...common, to: null, status: "skipped-limit", note: "read-only mode: forms are mapped, not submitted" });
            continue;
          }
          form = input.extract?.pages[state.pageId]?.forms.find((f) => f.locator === c.formLocator);
          if (!form) {
            addEdge({ ...common, to: null, status: "skipped-limit", note: "form not found in the extract data (not submitted)" });
            continue;
          }
        }

        // 3. Perform: restore the state when the previous action changed it.
        const restored = dirty;
        if (dirty) {
          await page.close().catch(() => undefined);
          page = await input.newPage();
          try {
            await restore(page, state.replay);
            dirty = false;
          } catch (err) {
            addEdge({ ...common, to: null, status: "failed", note: `could not restore the state: ${(err instanceof Error ? err.message : String(err)).split("\n")[0]}` });
            continue;
          }
        }
        const network: FlowEdge["network"] = [];
        const byRequest = new Map<Request, FlowEdge["network"][number]>();
        const onRequest = (r: Request) => {
          const type = r.resourceType();
          if (type !== "xhr" && type !== "fetch" && !(type === "document" && r.method() !== "GET")) return;
          const entry = { method: r.method(), url: redactUrl(r.url()), status: null as number | null };
          byRequest.set(r, entry);
          network.push(entry);
        };
        const onResponse = (res: import("playwright").Response) => {
          const e = byRequest.get(res.request());
          if (e) e.status = res.status();
        };
        const onFailed = (r: Request) => {
          const e = byRequest.get(r);
          if (e && /BLOCKED_BY_CLIENT/i.test(r.failure()?.errorText ?? "")) e.blocked = true;
        };
        const pageErrors: string[] = [];
        const onPageError = (err: Error) => pageErrors.push(err.message.split("\n")[0].slice(0, 200));
        page.on("request", onRequest);
        page.on("response", onResponse);
        page.on("requestfailed", onFailed);
        page.on("pageerror", onPageError);
        const started = Date.now();
        let input_: Record<string, string> | undefined;
        try {
          const before: UiSnapshot = restored ? await snapshot(page) : base;
          if (form) {
            const values = caseValues(form, validCase(form), input.runId);
            const filled = await fillFields(page, form, values);
            input_ = Object.fromEntries(filled.filter((f) => f.op !== "none").map((f) => [f.field.name ?? f.locator, displayValue(f.field, f.value || "checked")]));
            await input.requestGuard.allowSubmissions(async () => {
              await page.locator(c.locator).first().click({ timeout: 4000 });
              await settle(page);
            });
          } else {
            await page.locator(c.locator).first().click({ timeout: 4000 });
            await settle(page);
          }
          await page.waitForTimeout(100);
          const after = await snapshot(page);
          const urlChanged: boolean = stripHash(after.url) !== stripHash(before.url);
          const modalOpened = after.dialogs > before.dialogs;
          const domChanged = after.signature !== before.signature;
          dirty = urlChanged || modalOpened || domChanged;
          let to: string | null = state.id;
          let note: string | undefined;

          if (urlChanged) {
            const url = normalizeUrl(after.url);
            if (new URL(url).origin !== origin) {
              to = null;
              note = "left the site";
            } else if (byKey.has(url)) to = byKey.get(url)!;
            else if (states.size >= opts.maxStates) {
              to = null;
              note = `new page not added: maxStates (${opts.maxStates}) reached`;
            } else {
              const s: ExplorerState = {
                id: uniqueId(slug(url)),
                kind: "page",
                url: redactUrl(url),
                title: after.title,
                domSignature: after.signature,
                depth: state.depth + 1,
                replay: { url, clicks: [] },
                parentKeys: new Set(),
                pageId: "",
                foundVia: "flow",
              };
              s.pageId = s.id;
              states.set(s.id, s);
              byKey.set(url, s.id);
              if (s.depth <= opts.maxDepth) queue.push(s.id);
              to = s.id;
            }
          } else if (modalOpened || domChanged) {
            const key = `ui|${normalizeUrl(after.url)}|${after.signature}`;
            const pageKey = normalizeUrl(after.url);
            const existingPage = byKey.get(pageKey);
            if (existingPage && states.get(existingPage)!.domSignature === after.signature) to = existingPage; // back to the page's own state (e.g. "Close")
            else if (byKey.has(key)) to = byKey.get(key)!;
            else if (states.size >= opts.maxStates) {
              to = null;
              note = `new state not added: maxStates (${opts.maxStates}) reached`;
            } else {
              const kind = after.dialogs > 0 && (modalOpened || state.kind === "modal") ? "modal" : "state";
              const s: ExplorerState = {
                id: uniqueId(`${state.pageId}~${hashSignature(key).slice(0, 6)}`),
                kind,
                url: redactUrl(normalizeUrl(after.url)),
                title: kind === "modal" && after.dialogLabel ? after.dialogLabel : `${after.title} (${c.label ?? "state"})`,
                domSignature: after.signature,
                depth: state.depth + 1,
                replay: { url: state.replay.url, clicks: [...state.replay.clicks, c.locator] },
                parentKeys: ownKeys,
                pageId: state.pageId,
                foundVia: "flow",
                marker: kind === "modal" ? "role=dialog" : newMarker(before, after),
              };
              states.set(s.id, s);
              byKey.set(key, s.id);
              if (s.depth <= opts.maxDepth) queue.push(s.id);
              to = s.id;
            }
          }
          const edge = addEdge({ ...common, to, status: "explored", urlChanged, modalOpened, domChanged, network, ...(note ? { note } : {}) });
          if (input_) (edge as FlowEdge & { input?: Record<string, string> }).input = input_;
          (edge as FlowEdge & { durationMs?: number }).durationMs = Date.now() - started;
          if (pageErrors.length) input.onPageError?.(state, c, pageErrors[0]);
        } catch (err) {
          dirty = true;
          addEdge({ ...common, to: null, status: "failed", network, note: (err instanceof Error ? err.message : String(err)).split("\n")[0].slice(0, 200) });
        } finally {
          page.off("request", onRequest);
          page.off("response", onResponse);
          page.off("requestfailed", onFailed);
          page.off("pageerror", onPageError);
        }
      }
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  return { states: Array.from(states.values()), edges, timedOut };
}

/** FlowState as written to result.json (explorer-only fields dropped, additive ones kept). */
export function toFlowState(s: ExplorerState): FlowState & { marker?: string; depth: number; replay: Replay } {
  return {
    id: s.id,
    kind: s.kind,
    url: s.url,
    title: s.title,
    domSignature: s.domSignature,
    ...(s.screenshot ? { screenshot: s.screenshot } : {}),
    ...(s.marker ? { marker: s.marker } : {}),
    depth: s.depth,
    replay: { url: redactUrl(s.replay.url), clicks: s.replay.clicks },
  };
}

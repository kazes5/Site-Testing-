// negative-paths (PLAN.md §2.3): for each auto flow, what happens on back, reload, a double
// click, and an expired session (cookies cleared mid-flow → expect a clean redirect to login,
// not an error page). Every scenario runs in a fresh guarded context; double clicks never run
// inside allowSubmissions(), so duplicate requests are detected when the browser tries to send
// them (the RequestGuard blocks them on production hosts).
import crypto from "crypto";
import type { BrowserContext, Page, Request } from "playwright";
import { deriveFlows, DerivedFlow, flowSteps } from "../../flows/derive";
import type { Replay } from "../../flows/explorer";
import { newGuardedContext, openGuardedSession } from "../../flows/session";
import { redactUrl } from "../../safety/redact";
import { countRecords, runTest } from "../../steps/interpreter";
import type { GeneratedTest, Step, TestRecord } from "../../steps/types";
import type { FlowEdge, FlowsData, NegativePathsData } from "../results";
import type { ActionContext, ActionDefinition, Severity } from "../types";

export interface NegativePathsOptions {
  maxFlows: number;
}

type Kind = NegativePathsData["scenarios"][number]["kind"];

const RULE: Record<Kind, { ruleId: string; severity: Severity; what: string; fix: string }> = {
  back: {
    ruleId: "negative-paths:back-broken",
    severity: "minor",
    what: "The browser's Back button does not return to the previous page cleanly",
    fix: "Make sure going back restores the previous page (no error, no blank page); use the History API for in-page navigation.",
  },
  reload: {
    ruleId: "negative-paths:reload-broken",
    severity: "moderate",
    what: "Reloading mid-flow shows an error",
    fix: "Make every page in the flow reloadable: keep the state in the URL or the session instead of only in memory, and handle a reload without a server error.",
  },
  "expired-session": {
    ruleId: "negative-paths:expired-session-error",
    severity: "serious",
    what: "An expired session leads to an error instead of the login page",
    fix: "When the session is missing or expired, redirect to the login page (or answer 401/403) instead of failing with a server error.",
  },
  "double-submit": {
    ruleId: "negative-paths:duplicate-request",
    severity: "moderate",
    what: "A double click sends the same data-changing request twice",
    fix: "Disable the button (or ignore repeated clicks) while the request is in flight, and make the server endpoint idempotent (e.g. with an idempotency key).",
  },
};

function hash(s: string): string {
  return crypto.createHash("sha1").update(s).digest("hex").slice(0, 10);
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(400);
  await page.waitForLoadState("networkidle", { timeout: 2000 }).catch(() => undefined);
}

interface DoubleTarget {
  id: string;
  flowId: string;
  replay: Replay;
  edge: FlowEdge;
}

/** Buttons worth double-clicking: those that sent a data-changing request, and the last button of each flow. */
function doubleTargets(data: FlowsData, derived: DerivedFlow[], max: number): DoubleTarget[] {
  const replayOf = new Map(data.states.map((s) => [s.id, (s as { replay?: Replay }).replay]));
  const out = new Map<string, DoubleTarget>();
  const add = (edge: FlowEdge, flowId: string) => {
    const replay = replayOf.get(edge.from);
    const key = `${edge.from}|${edge.locator}`;
    if (!replay || out.has(key) || !/^role=(button|tab)|^#/.test(edge.locator)) return;
    out.set(key, { id: `double-${hash(key)}`, flowId, replay, edge });
  };
  for (const e of data.edges) {
    if (e.status === "explored" && e.network.some((n) => !["GET", "HEAD", "OPTIONS"].includes(n.method.toUpperCase()))) add(e, `edge:${e.id}`);
  }
  for (const d of derived) add(d.edges[d.edges.length - 1], d.flow.id);
  return Array.from(out.values()).slice(0, max);
}

async function withContext<T>(ctx: ActionContext, session: Awaited<ReturnType<typeof openGuardedSession>>, fn: (page: Page, context: BrowserContext) => Promise<T>): Promise<T> {
  const context = await newGuardedContext(session, ctx);
  try {
    const page = await context.newPage();
    return await fn(page, context);
  } finally {
    await context.close().catch(() => undefined);
  }
}

export const negativePathsAction: ActionDefinition<NegativePathsOptions, NegativePathsData> = {
  id: "negative-paths",
  label: "Negative paths",
  description:
    "For each captured flow: the Back button, a reload mid-flow, a double click (looking for duplicate data-changing requests) and an expired session (cookies cleared mid-flow; a clean redirect to login is expected, not an error page). Read-only on production hosts.",
  category: "Robustness",
  kind: "site",
  risk: "interactive",
  dependsOn: ["flows"],
  defaultOptions: { maxFlows: 10 },
  parseOptions(raw) {
    const o = { ...this.defaultOptions, ...((raw as object) ?? {}) } as NegativePathsOptions;
    if (!Number.isInteger(o.maxFlows) || o.maxFlows < 1 || o.maxFlows > 100) throw new Error("maxFlows must be 1–100");
    return o;
  },

  async run(ctx, opts) {
    const data = ctx.artifact<FlowsData>("flows");
    if (!data) throw new Error("flows results not found: the flows action must run first");
    const mode = ctx.safety.interactiveMode;
    const all = deriveFlows(data);
    const derived = all.filter((d) => mode === "full" || !d.hasSubmit).slice(0, opts.maxFlows);
    if (derived.length < all.length) ctx.log("info", `${all.length - derived.length} flow(s) not covered (read-only mode or option maxFlows)`);

    // Step-format scenarios (exported with the suite): back, reload, expired session.
    const planned: { test: GeneratedTest; kind: Kind; flowId: string; label: string }[] = [];
    const add = (kind: Kind, flowId: string, label: string, startUrl: string, steps: Step[]) =>
      planned.push({
        kind,
        flowId,
        label,
        test: { id: `negative-${kind}-${hash(`${flowId}|${kind}`)}`, actionId: ctx.actionId, title: `${label}: ${kind}`, pageUrl: redactUrl(startUrl), tags: ["negative-paths", kind], steps },
      });
    const expiredRoots = new Set<string>();
    for (const d of derived) {
      const reach = flowSteps(d.root, d.edges, d.target);
      if (d.edges.some((e) => e.urlChanged)) {
        add("back", d.flow.id, d.flow.name, d.root.url, [...reach, { op: "back" }, { op: "expectUrl", template: pathOf(d.root.url) }]);
      }
      add("reload", d.flow.id, d.flow.name, d.root.url, [...reach, { op: "reload" }, { op: "expectStatus", max: 399 }, { op: "expectNoConsoleErrors" }]);
      if (ctx.settings.authProfile && !expiredRoots.has(d.root.url)) {
        expiredRoots.add(d.root.url);
        // 401/403 or a redirect to the login page pass; a 5xx error page fails.
        add("expired-session", d.flow.id, d.flow.name, d.root.url, [...reach, { op: "clearCookies" }, { op: "reload" }, { op: "expectStatus", max: 499 }]);
      }
    }
    if (!ctx.settings.authProfile) ctx.log("info", "No login session on this run: the expired-session scenario is skipped");
    const doubles = doubleTargets(data, derived, opts.maxFlows);

    const total = planned.length + doubles.length;
    const tests: GeneratedTest[] = [];
    const records: TestRecord[] = [];
    const scenarios: NegativePathsData["scenarios"] = [];
    let done = 0;
    ctx.progress(0, total);
    if (!total) return { tests, records, scenarios };

    const session = await openGuardedSession(ctx);
    try {
      for (const p of planned) {
        if (ctx.signal.aborted) throw new Error("Run cancelled");
        let landed = "";
        const record = await withContext(ctx, session, async (page) => {
          const r = await runTest(page, p.test, { runDir: ctx.runDir, screenshotDir: "test-screenshots/negative-paths", requestGuard: session.requestGuard, signal: ctx.signal });
          landed = pathOf(page.url());
          return r;
        });
        tests.push(p.test);
        records.push(record);
        ctx.emit({ type: "test_result", actionId: ctx.actionId, record });
        const passed = record.status === "passed";
        const note =
          p.kind === "expired-session" ? `after clearing cookies the page went to ${landed}${record.error ? ` (${record.error})` : ""}` : record.error;
        scenarios.push({ id: p.test.id, flowId: p.flowId, kind: p.kind, passed, ...(note ? { note } : {}) });
        if (record.status === "failed") report(ctx, p.kind, p.label, p.test.pageUrl, p.flowId, note ?? "");
        ctx.progress(++done, total, `${p.test.title} → ${record.status}`);
      }

      for (const t of doubles) {
        if (ctx.signal.aborted) throw new Error("Run cancelled");
        const label = t.edge.label ?? t.edge.locator;
        const result = await withContext(ctx, session, async (page) => {
          try {
            await page.goto(t.replay.url, { waitUntil: "domcontentloaded", timeout: 20_000 });
            await settle(page);
            for (const l of t.replay.clicks) {
              await page.locator(l).first().click({ timeout: 4000 });
              await settle(page);
            }
            const sent = new Map<string, number>();
            const onRequest = (r: Request) => {
              if (["GET", "HEAD", "OPTIONS"].includes(r.method().toUpperCase())) return;
              const key = `${r.method()} ${redactUrl(r.url())}`;
              sent.set(key, (sent.get(key) ?? 0) + 1);
            };
            page.on("request", onRequest);
            // Never inside allowSubmissions(): the guard decides, so nothing extra reaches the server.
            await page.locator(t.edge.locator).first().dblclick({ timeout: 4000 });
            await settle(page);
            page.off("request", onRequest);
            const dup = Array.from(sent.entries()).filter(([, n]) => n > 1);
            return dup.length
              ? { passed: false, note: `a double click on "${label}" sent ${dup.map(([k, n]) => `${k} ×${n}`).join(", ")}` }
              : { passed: true, note: sent.size ? `a double click sent ${Array.from(sent.keys()).join(", ")} once` : "no data-changing request" };
          } catch (err) {
            return { passed: false, error: true, note: `could not run: ${(err instanceof Error ? err.message : String(err)).split("\n")[0]}` };
          }
        });
        scenarios.push({ id: t.id, flowId: t.flowId, kind: "double-submit", passed: result.passed, note: result.note });
        if (!result.passed && !("error" in result)) {
          report(ctx, "double-submit", `"${label}" on ${pathOf(t.replay.url)}`, redactUrl(t.replay.url), t.flowId, result.note, t.edge.locator);
        }
        ctx.progress(++done, total, `double click "${label}" → ${result.passed ? "ok" : "problem"}`);
      }
    } finally {
      await session.close();
    }
    return { tests, records, scenarios };
  },

  summarize: (d) => {
    const c = countRecords(d.records);
    const failed = d.scenarios.filter((s) => !s.passed).length;
    return {
      score: d.scenarios.length ? Math.round(((d.scenarios.length - failed) / d.scenarios.length) * 100) : undefined,
      metrics: [
        { label: "Scenarios", value: d.scenarios.length },
        { label: "Passed", value: `${d.scenarios.length - failed}/${d.scenarios.length}`, tone: failed ? "bad" : "good" },
        { label: "Duplicate requests", value: d.scenarios.filter((s) => s.kind === "double-submit" && !s.passed).length },
        { label: "Expired-session checks", value: d.scenarios.filter((s) => s.kind === "expired-session").length },
      ],
      tests: c,
    };
  },
};

function report(ctx: ActionContext, kind: Kind, where: string, url: string | undefined, flowId: string, note: string, locator?: string): void {
  const r = RULE[kind];
  ctx.finding({
    id: crypto.createHash("sha1").update([ctx.actionId, r.ruleId, flowId, locator ?? ""].join("|")).digest("hex").slice(0, 16),
    ruleId: r.ruleId,
    severity: r.severity,
    title: `${r.what}: ${where}`,
    description: note,
    recommendation: r.fix,
    ...(url ? { url } : {}),
    flowId,
    ...(locator ? { locator } : {}),
    evidence: { snippet: note },
  });
}

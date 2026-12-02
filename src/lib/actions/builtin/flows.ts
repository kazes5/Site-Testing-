// flows: clicks through the site and records a state graph (PLAN.md §2.1, §5.2). The
// exploration itself lives in src/lib/flows/explorer.ts; this file wires it to the run.
import type { ExtractData } from "../../extract/types";
import { DEFAULT_FLOWS_OPTIONS, explore, FlowsOptions, toFlowState } from "../../flows/explorer";
import { openGuardedSession, readSitemap } from "../../flows/session";
import { writeMapOutputs } from "../../map/outputs";
import { redactUrl } from "../../safety/redact";
import type { FlowsData } from "../results";
import type { ActionDefinition } from "../types";

function int(v: unknown, name: string, min: number, max: number): number {
  if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) throw new Error(`${name} must be ${min}–${max}`);
  return v as number;
}

export const flowsAction: ActionDefinition<FlowsOptions, FlowsData> = {
  id: "flows",
  label: "Capture flows (state graph)",
  description:
    "From every mapped page, clicks buttons, tabs and links the crawl didn't follow, and records what happens: a new page, a dialog, a changed view, and the network calls made. Builds a state graph and adds it to the map. Dangerous buttons (delete, pay, sign out…) are skipped and shown on the map; on production hosts forms are mapped but not submitted.",
  category: "Mapping",
  kind: "site",
  risk: "interactive",
  dependsOn: ["discover", "extract"],
  defaultOptions: DEFAULT_FLOWS_OPTIONS,
  parseOptions(raw) {
    const o = { ...this.defaultOptions, ...((raw as object) ?? {}) } as FlowsOptions;
    return {
      maxStates: int(o.maxStates, "maxStates", 1, 500),
      maxActionsPerState: int(o.maxActionsPerState, "maxActionsPerState", 1, 100),
      maxDepth: int(o.maxDepth, "maxDepth", 0, 10),
      timeBudgetSec: int(o.timeBudgetSec, "timeBudgetSec", 10, 3600),
    };
  },

  async run(ctx, opts) {
    const sitemap = readSitemap(ctx.runDir);
    if (!sitemap?.pages.length) throw new Error("sitemap.json not found: the discover action must run first");
    const extract = ctx.artifact<ExtractData>("extract");
    const mode = ctx.safety.interactiveMode;
    if (mode === "read-only") ctx.log("info", "Read-only mode: forms are mapped, not submitted; any data-changing request is blocked");

    const session = await openGuardedSession(ctx);
    let explored = 0;
    let result;
    try {
      ctx.progress(0, sitemap.pages.length, `${sitemap.pages.length} page(s) to explore`);
      result = await explore({
        runId: ctx.runId,
        runDir: ctx.runDir,
        pages: sitemap.pages.map((p) => ({ id: p.id, url: p.url, finalUrl: p.finalUrl, title: p.title })),
        extract,
        mode,
        guard: ctx.guard,
        requestGuard: session.requestGuard,
        newPage: session.newPage,
        options: opts,
        signal: ctx.signal,
        log: (level, message) => ctx.log(level, message),
        onSkippedDangerous: (c, matched) =>
          ctx.emit({ type: "action_skipped_dangerous", actionId: ctx.actionId, label: c.label, locator: c.locator, matched }),
        onEdge: (e) => {
          if (e.status === "explored") explored++;
          ctx.event("flow_edge", e);
          ctx.progress(explored, undefined, `${e.label ?? e.locator} → ${e.status}${e.to && e.to !== e.from ? ` (${e.to})` : ""}`);
        },
        onPageError: (state, c, message) =>
          ctx.finding({
            ruleId: "flows:js-error-on-click",
            severity: "moderate",
            title: `Script error after clicking "${c.label ?? c.locator}" on ${new URL(state.url).pathname}`,
            description: `Clicking this control raised an uncaught JavaScript error: ${message}`,
            recommendation: "Open the page with the browser's developer tools, click the control and fix the script error it raises.",
            url: redactUrl(state.url),
            pageId: state.pageId,
            locator: c.locator,
            evidence: { snippet: message },
          }),
      });
    } finally {
      await session.close();
    }

    const edges = result.edges;
    const data: FlowsData = {
      mode,
      identity: ctx.settings.authProfile ? { profile: ctx.settings.authProfile } : "anonymous",
      states: result.states.map(toFlowState),
      edges,
      stats: {
        states: result.states.length,
        explored: edges.filter((e) => e.status === "explored").length,
        skippedDangerous: edges.filter((e) => e.status === "skipped-dangerous").length,
        skippedLimit: edges.filter((e) => e.status === "skipped-limit").length,
        failed: edges.filter((e) => e.status === "failed").length,
        blockedRequests: session.requestGuard.blocked.length,
        mutatingRequestsSent: session.requestGuard.mutatingRequestsSent,
      },
    };
    if (mode === "read-only" && data.stats.mutatingRequestsSent > 0) {
      ctx.log("error", `${data.stats.mutatingRequestsSent} mutating request(s) were sent in read-only mode`);
    }
    writeMapOutputs(ctx.runDir, extract, data); // click/submit edges and modal/state nodes on the map
    return data;
  },

  summarize: (d) => ({
    metrics: [
      { label: "Mode", value: d.mode, tone: d.mode === "read-only" ? "good" : "warn" },
      { label: "States", value: d.stats.states },
      { label: "Modals / views", value: d.states.filter((s) => s.kind !== "page").length },
      { label: "Actions explored", value: d.stats.explored },
      { label: "Skipped as dangerous", value: d.stats.skippedDangerous, tone: d.stats.skippedDangerous ? "warn" : "good" },
      { label: "Skipped (limits, read-only)", value: d.stats.skippedLimit },
      { label: "Failed", value: d.stats.failed, tone: d.stats.failed ? "warn" : "good" },
      { label: "Requests blocked by the guard", value: d.stats.blockedRequests },
      { label: "Mutating requests sent", value: d.stats.mutatingRequestsSent, tone: d.mode === "read-only" && d.stats.mutatingRequestsSent > 0 ? "bad" : "good" },
    ],
  }),
};

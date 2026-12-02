// flow-tests: replays click paths as step-format tests (PLAN.md §2.2). Flows come from the
// flows state graph (shortest path to each modal/state and to pages reached only by clicking)
// plus the flows saved for this host from the map. In read-only mode, flows with a submit
// step are not run.
import { deriveFlows, stepsHaveSubmit } from "../../flows/derive";
import { openGuardedSession, readSitemap } from "../../flows/session";
import { listFlows } from "../../flows/store";
import { redactUrl } from "../../safety/redact";
import { countRecords, runTest, stepTitle } from "../../steps/interpreter";
import type { GeneratedTest, TestRecord } from "../../steps/types";
import type { FlowsData, FlowTestsData, SavedFlow } from "../results";
import type { ActionDefinition } from "../types";

export interface FlowTestsOptions {
  includeSaved: boolean;
  maxFlows: number;
}

export function skippedRecord(test: GeneratedTest, reason: string): TestRecord {
  return {
    id: test.id,
    actionId: test.actionId,
    title: test.title,
    ...(test.pageUrl ? { pageUrl: test.pageUrl } : {}),
    status: "skipped",
    durationMs: 0,
    steps: test.steps.map((s, index) => ({ index, op: s.op, title: stepTitle(s), status: "skipped" as const, durationMs: 0 })),
    error: reason,
  };
}

function hostsOf(ctx: { url: string; runDir: string }): string[] {
  const hosts = [new URL(ctx.url).hostname, new URL(ctx.url).host];
  const origin = readSitemap(ctx.runDir)?.origin;
  if (origin) hosts.push(new URL(origin).hostname, new URL(origin).host);
  return Array.from(new Set(hosts));
}

export const flowTestsAction: ActionDefinition<FlowTestsOptions, FlowTestsData> = {
  id: "flow-tests",
  label: "Flow tests",
  description:
    "Replays click paths step by step and checks that each one still lands on the expected page, dialog or view: paths found by Capture flows plus the flows you saved from the map. On production hosts, flows that submit a form are not run.",
  category: "Functional",
  kind: "site",
  risk: "interactive",
  dependsOn: ["flows"],
  defaultOptions: { includeSaved: true, maxFlows: 30 },
  parseOptions(raw) {
    const o = { ...this.defaultOptions, ...((raw as object) ?? {}) } as FlowTestsOptions;
    if (typeof o.includeSaved !== "boolean") throw new Error("includeSaved must be true or false");
    if (!Number.isInteger(o.maxFlows) || o.maxFlows < 1 || o.maxFlows > 200) throw new Error("maxFlows must be 1–200");
    return o;
  },

  async run(ctx, opts) {
    const flowsData = ctx.artifact<FlowsData>("flows");
    if (!flowsData) throw new Error("flows results not found: the flows action must run first");
    const mode = ctx.safety.interactiveMode;
    const auto = deriveFlows(flowsData).map((d) => d.flow);
    // Saved flows are keyed by hostname (no port, as run.safety.host); only those starting on this run's host:port are replayed.
    const hosts = hostsOf(ctx);
    const seen = new Set<string>();
    const saved: SavedFlow[] = (opts.includeSaved ? hosts.flatMap((h) => listFlows(h)) : []).filter((f) => {
      if (seen.has(f.id)) return false;
      seen.add(f.id);
      try {
        return hosts.includes(new URL(f.startUrl).host);
      } catch {
        return false;
      }
    });
    let flows = [...saved, ...auto];
    if (flows.length > opts.maxFlows) {
      ctx.log("warn", `${flows.length - opts.maxFlows} flow(s) not run (option maxFlows = ${opts.maxFlows})`);
      flows = flows.slice(0, opts.maxFlows);
    }
    ctx.log("info", `${auto.length} auto-derived flow(s), ${saved.length} saved flow(s)`);

    const tests: GeneratedTest[] = flows.map((f) => ({
      id: `flow-tests-${f.id}`,
      actionId: ctx.actionId,
      title: `Flow "${f.name}" (${f.source})`,
      description: `Replays ${f.steps.filter((s) => s.op === "click" || s.op === "submit").length} action(s) and checks where they land`,
      pageUrl: redactUrl(f.startUrl),
      tags: ["flow", f.source],
      steps: f.steps,
    }));

    const records: TestRecord[] = [];
    ctx.progress(0, tests.length);
    const session = tests.length ? await openGuardedSession(ctx) : null;
    try {
      for (const [i, test] of tests.entries()) {
        if (ctx.signal.aborted) throw new Error("Run cancelled");
        let record: TestRecord;
        if (mode !== "full" && stepsHaveSubmit(test.steps)) {
          record = skippedRecord(test, "read-only mode: flows that submit a form only run with the form-submissions opt-in");
        } else {
          const page = await session!.newPage();
          try {
            record = await runTest(page, test, { runDir: ctx.runDir, screenshotDir: "test-screenshots/flow-tests", requestGuard: session!.requestGuard, signal: ctx.signal });
          } finally {
            await page.close().catch(() => undefined);
          }
        }
        records.push(record);
        ctx.emit({ type: "test_result", actionId: ctx.actionId, record });
        ctx.progress(i + 1, tests.length, `${test.title} → ${record.status}`);
        if (record.status === "failed") {
          ctx.finding({
            ruleId: "flow-tests:flow-failed",
            severity: "moderate",
            title: `Flow no longer works: ${flows[i].name}`,
            description: `Replaying the flow failed: ${record.error ?? "a step failed"}`,
            recommendation:
              "Open the start page and repeat the steps by hand. If the page changed on purpose, update or re-save the flow; otherwise fix the control or view that no longer responds.",
            url: test.pageUrl,
            flowId: flows[i].id,
            ...(record.screenshot ? { evidence: { screenshot: record.screenshot, snippet: record.error } } : { evidence: { snippet: record.error } }),
          });
        }
      }
    } finally {
      await session?.close();
    }
    return { flows, tests, records };
  },

  summarize: (d) => {
    const c = countRecords(d.records);
    return {
      score: c.passed + c.failed ? Math.round((c.passed / (c.passed + c.failed)) * 100) : undefined,
      metrics: [
        { label: "Flows", value: d.flows.length },
        { label: "Auto-derived", value: d.flows.filter((f) => f.source === "auto").length },
        { label: "Saved", value: d.flows.filter((f) => f.source === "saved").length },
        { label: "Passed", value: `${c.passed}/${d.records.length}`, tone: c.failed ? "bad" : "good" },
        { label: "Skipped (read-only)", value: c.skipped },
      ],
      tests: c,
    };
  },
};

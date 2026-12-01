import fs from "fs";
import path from "path";
import { beforeEach, describe, expect, it } from "vitest";
import { ActionRegistry } from "@/lib/actions/registry";
import type { ActionDefinition } from "@/lib/actions/types";
import { RunManager, RunRequestError } from "@/lib/runs/runManager";
import { readRunState, writeRunState } from "@/lib/runs/runStore";
import type { RunState } from "@/lib/runs/types";
import { useTempDataDir, waitFor } from "./helpers";

const base = { description: "", category: "Functional" as const, risk: "passive" as const, defaultOptions: {} };

function testRegistry(): ActionRegistry {
  const r = new ActionRegistry();
  const defs: ActionDefinition[] = [
    {
      ...base,
      id: "crawl",
      label: "Crawl",
      kind: "foundation",
      dependsOn: [],
      defaultOptions: { pages: 2 },
      async run(ctx, opts: { pages: number }) {
        for (let i = 0; i < opts.pages; i++) {
          const pc = { url: `${ctx.url}p${i}`, depth: 1, pageId: `p${i}` };
          for (const c of ctx.collectors) await c.beforeNavigate?.({} as any, pc);
          for (const c of ctx.collectors) await c.afterLoad({} as any, pc);
          ctx.progress(i + 1, opts.pages);
        }
        return { pages: opts.pages };
      },
    },
    {
      ...base,
      id: "count",
      label: "Count",
      kind: "page-collector",
      dependsOn: ["crawl"],
      collector() {
        let n = 0;
        return { afterLoad: async () => void n++, finalize: () => ({ count: n }) };
      },
    },
    {
      ...base,
      id: "boom",
      label: "Boom",
      kind: "page-collector",
      dependsOn: ["crawl"],
      collector: () => ({
        afterLoad: async () => {
          throw new Error("collector exploded");
        },
        finalize: () => null,
      }),
    },
    {
      ...base,
      id: "check",
      label: "Check",
      kind: "site",
      dependsOn: ["crawl"],
      async run(ctx) {
        const crawl = ctx.artifact<{ pages: number }>("crawl");
        ctx.finding({ ruleId: "demo:issue", severity: "serious", title: "Issue", description: "d", recommendation: "r", url: ctx.url });
        return { sawPages: crawl?.pages };
      },
      summarize: (r: { sawPages: number }) => ({ metrics: [{ label: "pages", value: r.sawPages }] }),
    },
    { ...base, id: "fails", label: "Fails", kind: "site", dependsOn: [], run: async () => { throw new Error("kaput"); } },
    { ...base, id: "after-fail", label: "After fail", kind: "site", dependsOn: ["fails"], run: async () => "never" },
    {
      ...base,
      id: "review",
      label: "Review",
      kind: "gate",
      dependsOn: [],
      run: async (ctx) => ({ approved: await ctx.waitForInput<string>("Approve?") }),
    },
    {
      ...base,
      id: "slow",
      label: "Slow",
      kind: "site",
      dependsOn: [],
      run: (ctx) =>
        new Promise((resolve, reject) => {
          const t = setTimeout(() => resolve("done"), 5000);
          ctx.signal.addEventListener("abort", () => {
            clearTimeout(t);
            reject(new Error("aborted"));
          });
        }),
    },
    { ...base, id: "inject", label: "Injection", kind: "site", risk: "intrusive", dependsOn: [], run: async () => "ran" },
  ];
  defs.forEach((d) => r.register(d));
  return r;
}

const req = (ids: string[], extra: object = {}) => ({ url: "https://shop.example.com/", actions: ids.map((id) => ({ id })), attestation: true, ...extra });

describe("RunManager", () => {
  let manager: RunManager;
  beforeEach(() => {
    useTempDataDir();
    manager = new RunManager({ registry: testRegistry() });
  });

  it("runs actions in dependency order, attaches collectors and persists results", async () => {
    const created = manager.createRun(req(["check", "count"]));
    expect(created.actions.map((a) => [a.id, a.autoIncluded])).toEqual([
      ["crawl", true],
      ["check", false],
      ["count", false],
    ]);
    await manager.idle();

    const state = readRunState(created.runId)!;
    expect(state.status).toBe("completed");
    expect(state.actions.every((a) => a.status === "succeeded")).toBe(true);
    expect(state.safety).toMatchObject({ hostLabel: "production", interactiveMode: "read-only" });

    const dir = path.join(process.env.SE_DATA_DIR!, "runs", created.runId, "actions");
    expect(JSON.parse(fs.readFileSync(path.join(dir, "count", "result.json"), "utf-8")).data).toEqual({ count: 2 });
    const check = JSON.parse(fs.readFileSync(path.join(dir, "check", "result.json"), "utf-8"));
    expect(check.data).toEqual({ sawPages: 2 });
    expect(check.summary.findingCounts.serious).toBe(1);
    expect(check.summary.metrics).toEqual([{ label: "pages", value: 2 }]);
    expect(check.findings[0].id).toMatch(/^[0-9a-f]{16}$/);

    const types = manager.eventLog(created.runId).readSince(0).map((e) => e.type);
    expect(types[0]).toBe("run_status");
    expect(types).toContain("action_progress");
    expect(types).toContain("finding");
    expect(types[types.length - 1]).toBe("run_status");
  });

  it("isolates a failing collector without breaking the crawl or the other collectors", async () => {
    const { runId } = manager.createRun(req(["count", "boom"]));
    await manager.idle();
    const state = readRunState(runId)!;
    const status = Object.fromEntries(state.actions.map((a) => [a.id, a.status]));
    expect(status).toEqual({ crawl: "succeeded", count: "succeeded", boom: "failed" });
    expect(state.actions.find((a) => a.id === "boom")!.error).toContain("collector exploded");
    expect(state.status).toBe("completed_with_errors");
  });

  it("skips dependents of a failed action and keeps running the rest", async () => {
    const { runId } = manager.createRun(req(["after-fail", "check"]));
    await manager.idle();
    const state = readRunState(runId)!;
    const byId = Object.fromEntries(state.actions.map((a) => [a.id, a]));
    expect(byId.fails.status).toBe("failed");
    expect(byId.fails.error).toBe("kaput");
    expect(byId["after-fail"].status).toBe("skipped");
    expect(byId["after-fail"].skipReason).toContain('"fails" failed');
    expect(byId.check.status).toBe("succeeded");
  });

  it("pauses at a gate until input arrives", async () => {
    const { runId } = manager.createRun(req(["review"]));
    await waitFor(() => manager.getRun(runId)?.status === "awaiting_input");
    expect(manager.submitInput(runId, "nope", "x")).toBe(false);
    expect(manager.submitInput(runId, "review", "yes")).toBe(true);
    await manager.idle();
    expect(readRunState(runId)!.status).toBe("completed");
    const result = JSON.parse(fs.readFileSync(path.join(process.env.SE_DATA_DIR!, "runs", runId, "actions/review/result.json"), "utf-8"));
    expect(result.data).toEqual({ approved: "yes" });
  });

  it("cancels the active run and a queued run", async () => {
    const first = manager.createRun(req(["slow"]));
    const second = manager.createRun(req(["check"]));
    await waitFor(() => manager.getRun(first.runId)?.status === "running");
    expect(readRunState(second.runId)!.status).toBe("queued"); // one active run at a time
    expect(manager.cancel(second.runId)).toBe(true);
    expect(manager.cancel(first.runId)).toBe(true);
    await manager.idle();
    expect(readRunState(first.runId)!.status).toBe("cancelled");
    expect(readRunState(first.runId)!.actions[0].status).toBe("cancelled");
    expect(readRunState(second.runId)!.status).toBe("cancelled");
  });

  it("cancels a run waiting at a gate", async () => {
    const { runId } = manager.createRun(req(["review"]));
    await waitFor(() => manager.getRun(runId)?.status === "awaiting_input");
    manager.cancel(runId);
    await manager.idle();
    expect(readRunState(runId)!.status).toBe("cancelled");
  });

  it("rejects invalid requests and unconfirmed intrusive actions", () => {
    expect(() => manager.createRun(req(["nope"]))).toThrow(RunRequestError);
    expect(() => manager.createRun({ ...req(["check"]), attestation: false })).toThrow(/permission/);
    expect(() => manager.createRun(req(["inject"]))).toThrow(/Intrusive actions selected \(Injection\)/);
    expect(() => manager.createRun({ ...req(["check"]), url: "not-a-url" })).toThrow(RunRequestError);
    expect(() => manager.createRun({ ...req([]) })).toThrow(RunRequestError);
  });

  it("runs intrusive actions when asked for with the hostname confirmed", async () => {
    const { runId } = manager.createRun(req(["inject"], { optIns: { intrusive: true }, confirmHost: "shop.example.com" }));
    await manager.idle();
    const state = readRunState(runId)!;
    expect(state.status).toBe("completed");
    expect(state.safety).toMatchObject({ intrusiveAllowed: true, confirmedHost: "shop.example.com" });
  });

  it("merges and validates action options", async () => {
    const { runId } = manager.createRun({ ...req([]), actions: [{ id: "crawl", options: { pages: 5 } }] });
    await manager.idle();
    expect(readRunState(runId)!.actions[0].options).toEqual({ pages: 5 });
    expect(() => manager.createRun({ ...req([]), actions: [{ id: "crawl", options: "bad" }] })).toThrow(/options must be an object/);
  });

  it("marks runs left running by a previous process as interrupted, and resumes them", async () => {
    const { runId } = manager.createRun(req(["check"]));
    await manager.idle();
    const state = readRunState(runId)!;
    const stale: RunState = {
      ...state,
      status: "running",
      actions: state.actions.map((a) => (a.id === "check" ? { ...a, status: "running" } : a)),
    };
    writeRunState(stale);

    const restarted = new RunManager({ registry: testRegistry() });
    const recovered = readRunState(runId)!;
    expect(recovered.status).toBe("interrupted");
    expect(recovered.actions.find((a) => a.id === "check")!.status).toBe("cancelled");

    restarted.resume(runId);
    await restarted.idle();
    const resumed = readRunState(runId)!;
    expect(resumed.status).toBe("completed");
    expect(resumed.actions.map((a) => a.status)).toEqual(["succeeded", "succeeded"]);
    expect(() => restarted.resume(runId)).toThrow(/cannot be resumed/);
  });
});

describe("RunManager availability", () => {
  it("rejects actions that report themselves unavailable", () => {
    useTempDataDir();
    const r = testRegistry();
    r.register({ ...base, id: "needs-key", label: "Needs key", kind: "site", dependsOn: [], run: async () => null, isAvailable: () => ({ available: false, reason: "ANTHROPIC_API_KEY is not set" }) });
    const m = new RunManager({ registry: r });
    expect(() => m.createRun(req(["needs-key"]))).toThrow(/Needs key is not available: ANTHROPIC_API_KEY is not set/);
  });
});

describe("RunManager onRunFinished", () => {
  it("runs once after a run finishes and never fails the run", async () => {
    useTempDataDir();
    const seen: string[] = [];
    const m = new RunManager({
      registry: testRegistry(),
      onRunFinished: async (state) => {
        seen.push(`${state.runId}:${state.status}`);
        throw new Error("report exploded");
      },
    });
    const { runId } = m.createRun(req(["check"]));
    await m.idle();
    expect(seen).toEqual([`${runId}:completed`]);
    expect(readRunState(runId)!.status).toBe("completed");
    const log = m.eventLog(runId).readSince(0);
    expect(log.some((e) => e.type === "log" && e.level === "error" && e.message.includes("report exploded"))).toBe(true);
  });

  it("also runs for cancelled runs", async () => {
    useTempDataDir();
    const seen: string[] = [];
    const m = new RunManager({ registry: testRegistry(), onRunFinished: (s) => void seen.push(s.status) });
    const { runId } = m.createRun(req(["slow"]));
    await waitFor(() => m.getRun(runId)?.status === "running");
    m.cancel(runId);
    await m.idle();
    expect(seen).toEqual(["cancelled"]);
  });
});

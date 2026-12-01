// Acceptance: the review gate (ai-plan → review). ai-plan needs an API key, so it is replaced by
// a stub in a test registry that returns a fixed AiPlanData built from the crawled pages.
import fs from "fs";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ActionRegistry } from "@/lib/actions/registry";
import type { AiPlanData, ReviewData } from "@/lib/actions/results";
import type { ActionDefinition } from "@/lib/actions/types";
import { createRegistry } from "@/lib/runs";
import { RunManager } from "@/lib/runs/runManager";
import { readRunState } from "@/lib/runs/runStore";
import type { Sitemap, TestCase, TestPlan } from "@/lib/types";
import { createQaRun, openRun, QaEnv, startQaEnv, waitFor } from "./helpers";

function planFor(runId: string, sitemap: Sitemap): TestPlan {
  const pages = sitemap.pages.filter((p) => /\/qa\/(signup|account)$/.test(new URL(p.url).pathname));
  const tc = (id: string, description: string, included: boolean): TestCase => ({
    id,
    description,
    type: "functional",
    steps: [`Navigate to the page`, `Verify the heading is visible`],
    expectedResult: "The page shows its heading",
    priority: "medium",
    included,
  });
  return {
    runId,
    generatedAt: "2026-12-01T00:00:00.000Z",
    pages: pages.map((p) => ({
      pageId: p.id,
      url: p.url,
      components: [
        { name: "Main", description: "Main content", testCases: [tc(`${p.id}-tc1`, `Heading visible on ${p.id}`, true), tc(`${p.id}-tc2`, `Form present on ${p.id}`, true)] },
      ],
    })),
  };
}

/** The real registry with ai-plan swapped for an always-available stub. */
function registryWithStubAiPlan(): ActionRegistry {
  const real = createRegistry();
  const r = new ActionRegistry();
  for (const d of real.list()) if (d.id !== "ai-plan") r.register(d);
  const original = real.get("ai-plan");
  const stub: ActionDefinition<Record<string, never>, AiPlanData> = {
    id: "ai-plan",
    label: original?.label ?? "AI-suggested test cases",
    description: "Stub ai-plan for acceptance tests (returns a fixed plan).",
    category: "Suite",
    kind: "site",
    risk: "passive",
    dependsOn: ["discover"],
    defaultOptions: {},
    isAvailable: () => ({ available: true }),
    async run(ctx) {
      const sitemap = JSON.parse(fs.readFileSync(path.join(ctx.runDir, "sitemap.json"), "utf-8")) as Sitemap;
      return { provider: "anthropic", model: "stub-model", plan: planFor(ctx.runId, sitemap) };
    },
  };
  r.register(stub);
  return r;
}

let env: QaEnv;
beforeAll(async () => {
  env = await startQaEnv({ registry: registryWithStubAiPlan() });
});
afterAll(() => env?.close());

describe("review gate", () => {
  it("pauses at review; submitInput(plan) writes test-plan.json and ReviewData", async () => {
    const created = createQaRun(env, ["review"]);
    expect(created.actions.map((a) => a.id)).toEqual(["discover", "ai-plan", "review"]);
    await waitFor(() => env.manager.getRun(created.runId)?.status === "awaiting_input", 180_000, "review to wait for input");
    const waiting = env.manager.getRun(created.runId)!;
    expect(waiting.actions.find((a) => a.id === "review")!.status).toBe("awaiting_input");
    expect(env.manager.eventLog(created.runId).readSince(0).some((e) => e.type === "awaiting_input" && e.actionId === "review")).toBe(true);

    const aiPlan = openRun(env, created.runId).result<AiPlanData>("ai-plan").data;
    expect(aiPlan.plan.pages.length).toBe(2);

    // The user edits the plan: drops one case and rewords another.
    const edited: TestPlan = JSON.parse(JSON.stringify(aiPlan.plan));
    edited.pages[0].components[0].testCases[1].included = false;
    edited.pages[1].components[0].testCases[0].description = "Edited by the reviewer";
    const included = edited.pages.flatMap((p) => p.components.flatMap((c) => c.testCases)).filter((t) => t.included);

    expect(env.manager.submitInput(created.runId, "review", { plan: edited })).toBe(true);
    await env.manager.idle();

    const run = openRun(env, created.runId);
    expect(readRunState(created.runId)!.status).toBe("completed");
    const review = run.result<ReviewData>("review").data;
    expect(review.approvedCount).toBe(included.length);
    const approvedCases = review.plan.pages.flatMap((p) => p.components.flatMap((c) => c.testCases)).filter((t) => t.included);
    expect(approvedCases.map((t) => [t.id, t.description]).sort()).toEqual(included.map((t) => [t.id, t.description]).sort());
    expect(approvedCases.some((t) => t.description === "Edited by the reviewer")).toBe(true);

    const onDisk = JSON.parse(fs.readFileSync(path.join(run.runDir, "test-plan.json"), "utf-8")) as TestPlan;
    expect(onDisk).toEqual(review.plan);
  });

  it("a run waiting at review can be cancelled", async () => {
    const created = createQaRun(env, ["review"]);
    await waitFor(() => env.manager.getRun(created.runId)?.status === "awaiting_input", 180_000, "review to wait for input");
    expect(env.manager.cancel(created.runId)).toBe(true);
    await env.manager.idle();
    const state = readRunState(created.runId)!;
    expect(state.status).toBe("cancelled");
    expect(state.actions.find((a) => a.id === "review")!.status).toBe("cancelled");
    expect(fs.existsSync(path.join(env.dataDir, "runs", created.runId, "test-plan.json"))).toBe(false);
  });
});

// Gap test: a run waiting at the review gate survives a dashboard reload (events replay to the
// gate) and a server restart (interrupted → Resume → waits at review again → approve → done),
// without re-running the actions that already succeeded.
describe("review gate across reload and restart", () => {
  it("replays the gate, resumes after a restart and completes on approval", async () => {
    // A dedicated manager plays the server that is about to "die" while the run waits.
    const first = new RunManager({ registry: env.registry });
    const created = first.createRun({
      url: env.seed,
      actions: [{ id: "discover", options: { useSitemap: false } }, { id: "review" }],
      attestation: true,
      settings: { maxPages: 30, maxDepth: 2 },
    });
    const runId = created.runId;
    await waitFor(() => first.getRun(runId)?.status === "awaiting_input", 180_000, "review to wait for input");

    // Reload: a fresh client replays the event log; the gate is the latest state, and a
    // replay from the middle of the log (?since=N) still ends at the gate.
    const events = first.eventLog(runId).readSince(0);
    const lastRunStatus = [...events].reverse().find((e) => e.type === "run_status");
    expect(lastRunStatus && lastRunStatus.type === "run_status" && lastRunStatus.status).toBe("awaiting_input");
    expect(events[events.length - 1]).toMatchObject({ type: "awaiting_input", actionId: "review" });
    const mid = events[Math.floor(events.length / 2)].seq;
    expect(first.eventLog(runId).readSince(mid).at(-1)).toMatchObject({ type: "awaiting_input", actionId: "review" });
    const waitingState = readRunState(runId)!;
    expect(waitingState.status).toBe("awaiting_input");
    const startedBefore = Object.fromEntries(waitingState.actions.map((a) => [a.id, a.startedAt]));

    // Restart: a new process marks the waiting run interrupted.
    const restarted = new RunManager({ registry: env.registry });
    const interrupted = readRunState(runId)!;
    expect(interrupted.status).toBe("interrupted");
    expect(Object.fromEntries(interrupted.actions.map((a) => [a.id, a.status]))).toEqual({ discover: "succeeded", "ai-plan": "succeeded", review: "cancelled" });
    expect(restarted.submitInput(runId, "review", { plan: {} })).toBe(false); // nothing waits before Resume

    restarted.resume(runId);
    await waitFor(() => restarted.getRun(runId)?.status === "awaiting_input", 60_000, "review to wait again after resume");
    const resumed = restarted.getRun(runId)!;
    // succeeded actions are not re-run
    expect(resumed.actions.find((a) => a.id === "discover")!.startedAt).toBe(startedBefore.discover);
    expect(resumed.actions.find((a) => a.id === "ai-plan")!.startedAt).toBe(startedBefore["ai-plan"]);

    const plan = openRun(env, runId).result<AiPlanData>("ai-plan").data.plan;
    expect(restarted.submitInput(runId, "review", { plan })).toBe(true);
    await restarted.idle();
    const done = readRunState(runId)!;
    expect(done.status).toBe("completed");
    const review = openRun(env, runId).result<ReviewData>("review").data;
    expect(review.approvedCount).toBe(plan.pages.flatMap((p) => p.components.flatMap((c) => c.testCases)).filter((t) => t.included).length);
    expect(JSON.parse(fs.readFileSync(path.join(env.dataDir, "runs", runId, "test-plan.json"), "utf-8"))).toEqual(review.plan);
    // the abandoned first manager still holds its waiter in memory; it never touches the run again
  });
});

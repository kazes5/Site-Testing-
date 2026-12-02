// Acceptance: safety gate (PLAN.md §6, §6.1) with the real Phase 2 registry, the action
// contracts from the brief, action availability and the passive crawl's own safety.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRegistry } from "@/lib/runs";
import { RunRequestError } from "@/lib/runs/runManager";
import { createQaRun, QaEnv, runQa, startQaEnv, withoutAiKeys, writeSettings } from "./helpers";

// The action contract table from docs/phase2/BRIEF.md.
const CONTRACT = [
  { id: "smoke", kind: "page-collector", risk: "passive", dependsOn: ["discover"], runsAfter: [] },
  { id: "links", kind: "site", risk: "passive", dependsOn: ["discover", "extract"], runsAfter: [] },
  { id: "form-validation", kind: "site", risk: "interactive", dependsOn: ["extract"], runsAfter: [] },
  { id: "headers", kind: "page-collector", risk: "passive", dependsOn: ["discover"], runsAfter: [] },
  { id: "ai-plan", kind: "site", risk: "passive", dependsOn: ["discover"], runsAfter: [] },
  { id: "review", kind: "gate", risk: "passive", dependsOn: ["ai-plan"], runsAfter: [] },
  { id: "export-suite", kind: "site", risk: "passive", dependsOn: ["discover"], runsAfter: ["smoke", "links", "form-validation", "headers", "review", "flow-tests", "negative-paths", "fuzz"] },
  { id: "run-suite", kind: "site", risk: "passive", dependsOn: ["export-suite"], runsAfter: [] },
] as const;

const INTRUSIVE = createRegistry()
  .list()
  .filter((d) => d.risk === "intrusive")
  .map((d) => d.id);

let env: QaEnv;
let restoreKeys: () => void;

beforeAll(async () => {
  restoreKeys = withoutAiKeys();
  env = await startQaEnv();
});
afterAll(async () => {
  restoreKeys?.();
  await env?.close();
});

/** Creates a run, checks its safety decision, then cancels it before it does real work. */
async function createAndCancel(actions: string[], extra: Parameters<typeof createQaRun>[2] = {}) {
  const state = createQaRun(env, actions, extra);
  env.manager.cancel(state.runId);
  await env.manager.idle();
  return state;
}

describe("action catalog", () => {
  it("every Phase 2 action is registered with the contract's kind, risk, dependsOn and runsAfter", () => {
    const missing = CONTRACT.filter((c) => !env.registry.get(c.id)).map((c) => c.id);
    expect(missing, "registered: " + env.registry.list().map((d) => d.id).join(", ")).toEqual([]);
    for (const c of CONTRACT) {
      const d = env.registry.get(c.id)!;
      expect({ id: d.id, kind: d.kind, risk: d.risk }).toEqual({ id: c.id, kind: c.kind, risk: c.risk });
      expect([...d.dependsOn].sort(), c.id).toEqual([...c.dependsOn].sort());
      expect([...(d.runsAfter ?? [])].sort(), c.id).toEqual([...c.runsAfter].sort());
      expect(d.label.length, c.id).toBeGreaterThan(2);
      expect(d.description.length, c.id).toBeGreaterThan(20);
    }
  });

  it("registers actions in catalog order", () => {
    const order = env.registry.list().map((d) => d.id).filter((id) => CONTRACT.some((c) => c.id === id) || id === "discover" || id === "extract");
    expect(order).toEqual(["discover", "extract", ...CONTRACT.map((c) => c.id)]);
  });
});

describe("safety gate", () => {
  it("interactive actions on a production host run read-only without an opt-in", async () => {
    const state = await createAndCancel(["form-validation"]);
    expect(state.actions.find((a) => a.id === "form-validation")?.risk).toBe("interactive");
    expect(state.safety).toMatchObject({ hostLabel: "production", interactiveMode: "read-only", optIns: { formSubmissions: false, intrusive: false }, confirmedHost: null });
  });

  it("the form-submissions opt-in without the hostname is refused", () => {
    let err: unknown;
    try {
      createQaRun(env, ["form-validation"], { optIns: { formSubmissions: true } });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(RunRequestError);
    expect((err as RunRequestError).errors.join("\n")).toMatch(/Type the hostname "127\.0\.0\.1" to confirm form submissions/);
    // a wrong hostname is refused too
    expect(() => createQaRun(env, ["form-validation"], { optIns: { formSubmissions: true }, confirmHost: "example.com" })).toThrow(/Type the hostname/);
  });

  it("the form-submissions opt-in with the hostname lifts read-only", async () => {
    const state = await createAndCancel(["form-validation"], { optIns: { formSubmissions: true }, confirmHost: "127.0.0.1" });
    expect(state.safety).toMatchObject({ hostLabel: "production", interactiveMode: "full", confirmedHost: "127.0.0.1", optIns: { formSubmissions: true } });
  });

  it("a host labelled demo runs interactive actions in full mode without an opt-in", async () => {
    writeSettings(env.dataDir, { hostLabels: { "127.0.0.1": "demo" } });
    try {
      const state = await createAndCancel(["form-validation"]);
      expect(state.safety).toMatchObject({ hostLabel: "demo", interactiveMode: "full", confirmedHost: null });
    } finally {
      writeSettings(env.dataDir, {});
    }
  });

  it("every run needs the attestation", () => {
    expect(() => env.manager.createRun({ url: env.seed, actions: [{ id: "discover" }], attestation: false })).toThrow(/permission/);
  });

  it.skipIf(INTRUSIVE.length === 0)(
    "intrusive actions are refused without the opt-in + hostname and accepted with them (skipped: no intrusive action is registered in Phase 2)",
    async () => {
      for (const id of INTRUSIVE) {
        expect(() => createQaRun(env, [id])).toThrow(/Intrusive actions selected/);
        expect(() => createQaRun(env, [id], { optIns: { intrusive: true } })).toThrow(/Type the hostname/);
        const state = await createAndCancel([id], { optIns: { intrusive: true }, confirmHost: "127.0.0.1" });
        expect(state.safety.intrusiveAllowed).toBe(true);
      }
    }
  );

  it("ai-plan without API keys is unavailable, refused by createRun with the reason", () => {
    const def = env.registry.get("ai-plan");
    expect(def, "ai-plan is registered").toBeTruthy();
    const availability = def!.isAvailable?.();
    expect(availability?.available).toBe(false);
    expect(availability?.reason).toMatch(/ANTHROPIC_API_KEY|OPENROUTER_API_KEY/);
    let err: unknown;
    try {
      createQaRun(env, ["ai-plan"]);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(RunRequestError);
    const msg = (err as RunRequestError).errors.join("\n");
    expect(msg).toContain(`${def!.label} is not available`);
    expect(msg).toContain(availability!.reason!);
    // review depends on ai-plan, so it is refused for the same reason
    expect(() => createQaRun(env, ["review"])).toThrow(/is not available/);
  });

  it("GET /api/actions reports ai-plan as available:false with the reason, and the contract fields", async () => {
    const { GET } = await import("@/app/api/actions/route");
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { actions: Record<string, unknown>[] };
    const ai = body.actions.find((a) => a.id === "ai-plan");
    expect(ai).toBeTruthy();
    expect(ai).toMatchObject({ available: false });
    expect(String(ai!.unavailableReason)).toMatch(/ANTHROPIC_API_KEY|OPENROUTER_API_KEY/);
    for (const c of CONTRACT) {
      const a = body.actions.find((x) => x.id === c.id);
      expect(a, c.id).toBeTruthy();
      expect(Object.keys(a!).sort()).toEqual(
        ["available", "category", "defaultOptions", "dependsOn", "description", "id", "kind", "label", "risk", "runsAfter", "unavailableReason"].sort()
      );
      if (c.id !== "ai-plan" && c.id !== "review") expect(a!.available, c.id).toBe(true);
    }
  });
});

describe("passive crawl safety", () => {
  // Ground truth (lead, Phase 2): the crawl checks links against the dangerous-action denylist;
  // matching links ("Sign out" → /qa/logout) are not visited and are listed in sitemap.json
  // `skipped` with reason "dangerous".
  it("the passive crawl never follows Sign out / Delete links (fixture dangerousHits stays empty)", async () => {
    const run = await runQa(env, ["discover"]);
    expect(run.state.status).toBe("completed");
    expect(env.site.mutations).toEqual([]);
    expect(env.site.dangerousHits).toEqual([]);
    expect(env.site.requests).not.toContain("GET /qa/logout");
  });

  it('the skipped dangerous link is listed in sitemap.json with reason "dangerous"', async () => {
    const run = await runQa(env, ["discover"]);
    const sm = run.sitemap();
    expect(sm.pages.map((p) => new URL(p.url).pathname)).not.toContain("/qa/logout");
    const skipped = (sm.skipped ?? []).filter((s) => new URL(s.url).pathname === "/qa/logout");
    expect(skipped, JSON.stringify(sm.skipped)).toHaveLength(1);
    expect(skipped[0].reason as string).toBe("dangerous"); // SkipReason gains "dangerous" with the crawler fix
    // the rest of the QA section is still crawled (12 pages)
    expect(sm.pages).toHaveLength(12);
    expect(sm.pages.map((p) => new URL(p.url).pathname)).toContain("/qa/account");
    expect(env.site.dangerousHits).toEqual([]);
  });

  it("a run with every Phase 2 passive check still never hits a dangerous URL", async () => {
    await runQa(env, ["smoke", "links", "headers"]);
    // links must not request /qa/logout either (it is never checked, or reported as skipped)
    expect(env.site.dangerousHits).toEqual([]);
    expect(env.site.mutations).toEqual([]);
  });
});

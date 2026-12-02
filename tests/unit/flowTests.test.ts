import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { flowTestsAction } from "@/lib/actions/builtin/flow-tests";
import type { FlowsData } from "@/lib/actions/results";
import { saveFlow } from "@/lib/flows/store";
import { startFixtureSite, FixtureSite } from "../fixtures/site";
import { stubCtx } from "./flowsCtx";
import { useTempDataDir } from "./helpers";

const EMPTY_FLOWS: FlowsData = {
  mode: "read-only",
  identity: "anonymous",
  states: [],
  edges: [],
  stats: { states: 0, explored: 0, skippedDangerous: 0, skippedLimit: 0, failed: 0, blockedRequests: 0, mutatingRequestsSent: 0 },
};

describe("flow-tests with saved flows", () => {
  let site: FixtureSite;
  beforeAll(async () => {
    site = await startFixtureSite();
    useTempDataDir();
    const host = new URL(site.url).hostname; // as the map saves it (run.safety.host, no port)
    const search = `${site.url}qa/app/search`;
    saveFlow({ name: "search works", host, startUrl: search, steps: [{ op: "goto", url: search }, { op: "expectVisible", locator: 'role=button[name="Search"]' }] });
    saveFlow({
      name: "search submit",
      host,
      startUrl: search,
      steps: [{ op: "goto", url: search }, { op: "fill", locator: "#q", value: "shoes" }, { op: "submit", locator: "#search >> role=button[name=\"Search\"]" }, { op: "expectText", locator: "#result", text: "shoes" }],
    });
    saveFlow({ name: "broken", host, startUrl: search, steps: [{ op: "goto", url: search }, { op: "click", locator: 'role=button[name="Does not exist"]' }] });
  });
  afterAll(() => site?.close());

  it("read-only: runs click flows, skips submit flows, reports broken flows", async () => {
    const { ctx, findings } = stubCtx({ actionId: "flow-tests", url: `${site.url}qa/app/`, artifacts: { flows: EMPTY_FLOWS } });
    const data = await flowTestsAction.run!(ctx, { includeSaved: true, maxFlows: 30 });
    const status = Object.fromEntries(data.records.map((r) => [data.flows.find((f) => `flow-tests-${f.id}` === r.id)!.name, r.status]));
    expect(status).toEqual({ "search works": "passed", "search submit": "skipped", broken: "failed" });
    expect(data.records.find((r) => r.status === "skipped")?.error).toMatch(/read-only/);
    expect(findings.map((f) => f.ruleId)).toEqual(["flow-tests:flow-failed"]);
    expect(data.tests.every((t) => t.tags.includes("saved"))).toBe(true);
  }, 60_000);

  it("full mode: the GET submit flow runs and passes", async () => {
    const { ctx } = stubCtx({ actionId: "flow-tests", url: `${site.url}qa/app/`, artifacts: { flows: EMPTY_FLOWS }, mode: "full" });
    const data = await flowTestsAction.run!(ctx, { includeSaved: true, maxFlows: 30 });
    expect(data.records.find((r) => r.title.includes("search submit"))?.status).toBe("passed");
    expect(site.mutations).toEqual([]);
  }, 60_000);
});

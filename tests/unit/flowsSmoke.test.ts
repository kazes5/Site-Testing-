// Phase 4 smoke run (MVP): discover + extract + flows + flow-tests + negative-paths + fuzz on
// the logged-in /qa/app/ fixture with an imported auth profile, in read-only mode.
import fs from "fs";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FlowsData, FlowTestsData, FuzzData, NegativePathsData } from "@/lib/actions/results";
import type { Finding } from "@/lib/actions/types";
import { importProfile } from "@/lib/auth/api";
import type { SiteGraph } from "@/lib/map/graph";
import { generateReport } from "@/lib/report";
import { createRegistry } from "@/lib/runs";
import { RunManager } from "@/lib/runs/runManager";
import { readRunState } from "@/lib/runs/runStore";
import type { RunEvent, RunState } from "@/lib/runs/types";
import { QA_SESSION_COOKIE, startFixtureSite, FixtureSite } from "../fixtures/site";
import { useTempDataDir } from "./helpers";

interface Result<T> {
  data: T;
  findings: Finding[];
}

function allFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? allFiles(p) : [p];
  });
}

describe("Phase 4 smoke: logged-in /qa/app/ with an imported auth profile (read-only)", () => {
  let site: FixtureSite;
  let state: RunState;
  let runDir: string;
  let events: RunEvent[];
  const read = <T,>(id: string) => JSON.parse(fs.readFileSync(path.join(runDir, "actions", id, "result.json"), "utf-8")) as Result<T>;

  beforeAll(async () => {
    site = await startFixtureSite();
    useTempDataDir();
    const host = new URL(site.url).hostname;
    const meta = await importProfile({ name: "qa-app", cookies: [{ ...QA_SESSION_COOKIE, domain: host, path: "/" }] });
    expect(meta).toMatchObject({ name: "qa-app", source: "imported", cookieCount: 1 });

    const manager = new RunManager({ registry: createRegistry() });
    const created = manager.createRun({
      url: `${site.url}qa/app/`,
      actions: [
        { id: "discover", options: { useSitemap: false } },
        { id: "extract" },
        { id: "flows" },
        { id: "flow-tests" },
        { id: "negative-paths" },
        { id: "fuzz" },
      ],
      settings: { maxPages: 20, maxDepth: 2, authProfile: "qa-app" },
      attestation: true,
    });
    await manager.idle();
    state = readRunState(created.runId)!;
    runDir = path.join(process.env.SE_DATA_DIR!, "runs", created.runId);
    events = manager.eventLog(created.runId).readSince(0);
    await generateReport(runDir); // the report must not contain secrets either
  }, 300_000);
  afterAll(() => site?.close());

  it("runs every action in read-only mode", () => {
    expect(state.safety.interactiveMode).toBe("read-only");
    expect(state.actions.map((a) => [a.id, a.status, a.error ?? ""])).toEqual(
      ["discover", "extract", "flows", "flow-tests", "negative-paths", "fuzz"].map((id) => [id, "succeeded", ""])
    );
  });

  it("crawled the protected pages with the login session", () => {
    const sitemap = JSON.parse(fs.readFileSync(path.join(runDir, "sitemap.json"), "utf-8"));
    const paths = sitemap.pages.map((p: { finalUrl?: string; url: string }) => new URL(p.finalUrl ?? p.url).pathname);
    expect(paths).toEqual(expect.arrayContaining(["/qa/app/dashboard", "/qa/app/shop", "/qa/app/checkout", "/qa/app/search"]));
    expect(paths).not.toContain("/qa/app/login");
  });

  it("flows finds the help modal and the Activity tab state", () => {
    const flows = read<FlowsData>("flows").data;
    expect(flows.identity).toEqual({ profile: "qa-app" });
    const modal = flows.states.find((s) => s.kind === "modal");
    expect(modal).toBeDefined();
    expect(modal!.url).toMatch(/\/qa\/app\/dashboard$/);
    const tab = flows.edges.find((e) => e.label === "Activity" && e.status === "explored");
    expect(tab?.domChanged).toBe(true);
    expect(flows.states.find((s) => s.id === tab!.to)?.kind).toBe("state");
    // merged into the map
    const graph = JSON.parse(fs.readFileSync(path.join(runDir, "graph.json"), "utf-8")) as SiteGraph;
    expect(graph.nodes.some((n) => n.kind === "modal")).toBe(true);
    expect(graph.nodes.some((n) => n.kind === "state")).toBe(true);
    expect(graph.edges.some((e) => e.kind === "click" && e.status === "explored")).toBe(true);
    expect(fs.readFileSync(path.join(runDir, "map.dot"), "utf-8")).toContain("skipped-dangerous");
  });

  it('skips "Place order" and "Sign out" as dangerous and never hits them', () => {
    const flows = read<FlowsData>("flows").data;
    const skipped = flows.edges.filter((e) => e.status === "skipped-dangerous").map((e) => e.label);
    expect(skipped).toEqual(expect.arrayContaining(["Place order", "Sign out"]));
    expect(site.dangerousHits).toEqual([]);
  });

  it("read-only: no mutations reached the site; the cart POST was blocked; the login POST was never sent", () => {
    expect(site.mutations).toEqual([]);
    const flows = read<FlowsData>("flows").data;
    expect(flows.stats.mutatingRequestsSent).toBe(0);
    const cart = flows.edges.find((e) => e.label === "Add to cart");
    expect(cart?.network).toEqual([expect.objectContaining({ method: "POST", blocked: true })]);
    expect(events.some((e) => e.type === "request_blocked" && e.url.endsWith("/qa/app/api/cart"))).toBe(true);
    expect(site.requests).not.toContain("POST /qa/app/login");
  });

  it("flow-tests replays the auto flows", () => {
    const ft = read<FlowTestsData>("flow-tests").data;
    expect(ft.flows.length).toBeGreaterThanOrEqual(2);
    expect(ft.tests.length).toBe(ft.records.length);
    expect(ft.records.every((r) => r.status === "passed")).toBe(true);
  });

  it("negative-paths covers reload, expired session and double clicks", () => {
    const np = read<NegativePathsData>("negative-paths");
    const kinds = new Set(np.data.scenarios.map((s) => s.kind));
    expect(kinds).toEqual(new Set(["reload", "expired-session", "double-submit"]));
    const expired = np.data.scenarios.filter((s) => s.kind === "expired-session");
    expect(expired.every((s) => s.passed)).toBe(true);
    // "Add to cart" sends a POST per click (no double-submit protection); blocked, but detected
    expect(np.findings.some((f) => f.ruleId === "negative-paths:duplicate-request")).toBe(true);
  });

  it("fuzz flags the unescaped echo and not the escaped search", () => {
    const fuzz = read<FuzzData>("fuzz");
    const unescaped = fuzz.findings.filter((f) => f.ruleId === "fuzz:unescaped-output");
    expect(unescaped.length).toBe(1);
    expect(unescaped[0].locator).toContain("#echo");
    expect(fuzz.data.fields.find((f) => f.formId === "search")?.problems).toBe(0);
  });

  it("no cookie value anywhere in the run folder (results, events, graph, report)", () => {
    expect(fs.existsSync(path.join(runDir, "report", "report.json"))).toBe(true);
    for (const file of allFiles(runDir)) {
      expect({ file, hit: fs.readFileSync(file).includes(QA_SESSION_COOKIE.value) }).toEqual({ file, hit: false });
    }
  });
});

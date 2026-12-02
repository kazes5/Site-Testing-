import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { GET, POST } from "@/app/api/flows/route";
import { DELETE } from "@/app/api/flows/[id]/route";
import type { FlowEdge, FlowsData } from "@/lib/actions/results";
import { deriveFlows } from "@/lib/flows/derive";
import { buildSiteGraph, mergeFlows, toDot, toMermaid } from "@/lib/map/graph";
import { RULES } from "@/lib/report/rules";
import { catalogEntry } from "@/lib/report/model/catalog";
import { useTempDataDir } from "./helpers";

beforeEach(() => {
  useTempDataDir();
});

const O = "https://app.example.com";
const edge = (id: string, from: string, to: string | null, label: string, extra: Partial<FlowEdge> = {}): FlowEdge => ({
  id,
  from,
  to,
  kind: "click",
  label,
  locator: `role=button[name="${label}"]`,
  status: "explored",
  urlChanged: false,
  modalOpened: false,
  domChanged: false,
  network: [],
  ...extra,
});
const flows: FlowsData = {
  mode: "read-only",
  identity: "anonymous",
  states: [
    { id: "home", kind: "page", url: `${O}/`, title: "Home", domSignature: "a", depth: 0 } as FlowsData["states"][number],
    { id: "home~m1", kind: "modal", url: `${O}/`, title: "Help", domSignature: "b", marker: "role=dialog", depth: 1 } as FlowsData["states"][number],
    { id: "home~s1", kind: "state", url: `${O}/`, title: "Home (Tab)", domSignature: "c", marker: 'role=button[name="More"]', depth: 1 } as FlowsData["states"][number],
    { id: "wizard", kind: "page", url: `${O}/wizard`, title: "Wizard", domSignature: "d", depth: 1 } as FlowsData["states"][number],
  ],
  edges: [
    edge("fe1", "home", "home~m1", "Open help", { modalOpened: true }),
    edge("fe2", "home", "home~s1", "Tab", { domChanged: true }),
    edge("fe3", "home~s1", "wizard", "Start", { urlChanged: true }),
    edge("fe4", "home", null, "Sign out", { status: "skipped-dangerous", note: "matches the dangerous-action list (logout)" }),
    edge("fe5", "home~m1", "home", "Close", { domChanged: true }),
  ],
  stats: { states: 4, explored: 4, skippedDangerous: 1, skippedLimit: 0, failed: 0, blockedRequests: 0, mutatingRequestsSent: 0 },
};

describe("auto-derived flows", () => {
  it("shortest click path to each modal, state and click-only page, compiled to steps", () => {
    const d = deriveFlows(flows);
    expect(d.map((x) => x.target.id).sort()).toEqual(["home~m1", "home~s1", "wizard"]);
    const wizard = d.find((x) => x.target.id === "wizard")!;
    expect(wizard.flow.steps).toEqual([
      { op: "goto", url: `${O}/` },
      { op: "expectStatus", max: 399 },
      { op: "click", locator: 'role=button[name="Tab"]' },
      { op: "click", locator: 'role=button[name="Start"]' },
      { op: "expectUrl", template: "/wizard" },
    ]);
    expect(wizard.flow).toMatchObject({ source: "auto", host: "app.example.com", name: "/: Tab → Start" });
    expect(d.find((x) => x.target.id === "home~m1")!.flow.steps.at(-1)).toEqual({ op: "expectVisible", locator: "role=dialog" });
  });
});

describe("graph merge", () => {
  it("adds modal/state nodes and click edges; skipped edges loop back to their source", () => {
    const base = buildSiteGraph({ runId: "r", seedUrl: `${O}/`, pages: [{ id: "home", url: `${O}/`, title: "Home", status: 200, depth: 0, links: [] }] });
    const g = mergeFlows(base, flows);
    expect(g.nodes.map((n) => [n.id, n.kind])).toEqual([["home", "page"], ["home~m1", "modal"], ["home~s1", "state"], ["wizard", "page"]]);
    expect(g.nodes.find((n) => n.id === "wizard")).toMatchObject({ foundVia: ["flow"], discoveredFrom: "home~s1" });
    const signOut = g.edges.find((e) => e.action?.label === "Sign out")!;
    expect(signOut).toMatchObject({ from: "home", to: "home", kind: "click", status: "skipped-dangerous", note: expect.stringContaining("logout") });
    expect(mergeFlows(g, flows).edges.length).toBe(g.edges.length); // idempotent
    expect(toDot(g)).toContain("skipped-dangerous");
    expect(toDot(g)).toContain("shape=component");
    expect(toMermaid(g)).toMatch(/-\. "Open help" \.->/);
  });
});

describe("saved flows API", () => {
  const post = (body: unknown) => POST(new NextRequest("http://localhost/api/flows", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
  const list = async (host: string) => (await GET(new NextRequest(`http://localhost/api/flows?host=${host}`))).json();

  it("saves, lists per host and deletes; password values are never stored", async () => {
    const res = await post({
      name: "Login then help",
      host: "127.0.0.1:3000",
      startUrl: "http://127.0.0.1:3000/login",
      steps: [
        { op: "goto", url: "http://127.0.0.1:3000/login" },
        { op: "fill", locator: "#password", value: "hunter2" },
        { op: "click", locator: 'role=button[name="Open help"]' },
      ],
    });
    expect(res.status).toBe(200);
    const saved = await res.json();
    expect(saved).toMatchObject({ source: "saved", host: "127.0.0.1:3000", id: expect.stringMatching(/^flow-/) });
    expect(JSON.stringify(saved)).not.toContain("hunter2");
    expect((await list("127.0.0.1:3000")).flows).toHaveLength(1);
    expect((await list("other.example")).flows).toEqual([]);
    const del = await DELETE(new NextRequest("http://localhost/x", { method: "DELETE" }), { params: { id: saved.id } });
    expect(del.status).toBe(200);
    expect((await list("127.0.0.1:3000")).flows).toEqual([]);
  });

  it("rejects invalid flows with 400 { error, errors[] }", async () => {
    const res = await post({ name: "", host: "bad host", startUrl: "nope", steps: [{ op: "explode" }] });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.errors.length).toBeGreaterThanOrEqual(3);
    expect((await GET(new NextRequest("http://localhost/api/flows"))).status).toBe(400);
  });
});

describe("rule catalog and report texts", () => {
  it("cover every Phase 4 rule id and action", () => {
    const ids = [
      "flows:js-error-on-click",
      "flow-tests:flow-failed",
      "negative-paths:duplicate-request",
      "negative-paths:back-broken",
      "negative-paths:reload-broken",
      "negative-paths:expired-session-error",
      "fuzz:unescaped-output",
      "fuzz:server-error",
      "fuzz:js-error",
      "fuzz:layout-overflow",
    ];
    for (const id of ids) expect({ id, ok: !!RULES[id]?.plainTitle && !!RULES[id]?.recommendation }).toEqual({ id, ok: true });
    for (const a of ["flows", "flow-tests", "negative-paths", "fuzz"]) expect(catalogEntry(a)?.methodology).toBeTruthy();
  });
});

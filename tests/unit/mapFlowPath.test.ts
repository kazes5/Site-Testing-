// Frontend helpers for the map's flow edges, "Save path as flow" and the session import parser.
import { describe, expect, it } from "vitest";
import { isUnresolved, shortestPath, stepsForPath } from "@/components/run/flowPath";
import { parseSessionJson } from "@/components/settings/LoginSessions";
import { sampleFlowGraph } from "../fixtures/results";

const ids = new Set(sampleFlowGraph.nodes.map((n) => n.id));

describe("map flow path", () => {
  it("treats skipped edges without a real target as unresolved, explored self-loops as resolved", () => {
    const byLabel = (l: string) => sampleFlowGraph.edges.find((e) => e.action?.label === l)!;
    expect(isUnresolved(byLabel("Sign out"), ids)).toBe(true); // to: ""
    expect(isUnresolved(byLabel("Place order"), ids)).toBe(true); // to: its own source
    expect(isUnresolved(byLabel("Add to cart"), ids)).toBe(false); // explored, no visible change
    expect(isUnresolved(byLabel("Open help"), ids)).toBe(false);
  });

  it("finds the shortest replayable path and compiles it to steps", () => {
    const help = sampleFlowGraph.nodes.find((n) => n.kind === "modal")!;
    const path = shortestPath(sampleFlowGraph, "qa-app-shop", help.id)!;
    expect(path.map((e) => e.kind)).toEqual(["link", "click"]);
    const steps = stepsForPath(sampleFlowGraph, "qa-app-shop", path);
    expect(steps[0]).toEqual({ op: "goto", url: sampleFlowGraph.nodes.find((n) => n.id === "qa-app-shop")!.url });
    expect(steps).toContainEqual({ op: "click", locator: 'role=button[name="Open help"]' });
    expect(steps.at(-1)).toEqual({ op: "expectVisible", locator: '[role="dialog"], [aria-modal="true"]' });
  });

  it("never routes through skipped edges", () => {
    // Checkout's "Place order" was skipped; the path back to the shop goes through links only.
    const back = shortestPath(sampleFlowGraph, "qa-app-checkout", "qa-app-shop")!;
    expect(back.every((e) => e.kind === "link")).toBe(true);
    expect(shortestPath(sampleFlowGraph, "qa-app-echo", "qa-app-shop")).toBeNull(); // echo has no way out
    const activity = sampleFlowGraph.nodes.find((n) => n.title === "Dashboard · Activity tab")!;
    expect(sampleFlowGraph.edges.some((e) => e.from === activity.id)).toBe(true); // only a skipped-limit edge
    expect(shortestPath(sampleFlowGraph, "qa-app-dashboard", activity.id)!.length).toBe(1);
    const results = sampleFlowGraph.nodes.find((n) => n.title === "Search results")!;
    const steps = stepsForPath(sampleFlowGraph, "qa-app-search", shortestPath(sampleFlowGraph, "qa-app-search", results.id)!);
    expect(steps).toContainEqual({ op: "fill", locator: "#q", value: "qa-explorer" });
    expect(steps.some((s) => s.op === "submit")).toBe(true);
  });
});

describe("session import parser", () => {
  it("accepts a storageState or a cookies list and never echoes values", () => {
    const state = parseSessionJson(JSON.stringify({ cookies: [{ name: "qa_session", value: "demo-session", domain: "127.0.0.1" }], origins: [] }));
    expect(state.ok && "storageState" in state.body).toBe(true);
    expect(state.ok && state.summary).toContain("1 cookie for 127.0.0.1");
    const list = parseSessionJson(JSON.stringify([{ name: "a", value: "secret-value", domain: ".example.com" }]));
    expect(list.ok && "cookies" in list.body).toBe(true);
    expect(JSON.stringify(list.ok ? list.summary : "")).not.toContain("secret-value");
    expect(parseSessionJson("{nope").ok).toBe(false);
    expect(parseSessionJson('{"foo":1}').ok).toBe(false);
  });
});

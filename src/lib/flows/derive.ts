// Auto-derived flows (PLAN.md §2.2): the shortest click path from a crawled page to each modal
// or state, and to each page reached only by clicking, compiled to the step format.
import crypto from "crypto";
import type { FlowEdge, FlowsData, FlowState, SavedFlow } from "../actions/results";
import type { Step } from "../steps/types";

/** FlowState as the flows action writes it (with its additive fields). */
export type WrittenFlowState = FlowState & { marker?: string; depth?: number };

export interface DerivedFlow {
  flow: SavedFlow;
  root: WrittenFlowState;
  target: WrittenFlowState;
  edges: FlowEdge[];
  hasSubmit: boolean;
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/** The expectation that proves the target state is showing. */
export function targetExpectation(target: WrittenFlowState): Step | null {
  if (target.kind === "page") return { op: "expectUrl", template: pathOf(target.url) };
  if (target.kind === "modal") return { op: "expectVisible", locator: target.marker ?? "role=dialog" };
  return target.marker ? { op: "expectVisible", locator: target.marker } : null;
}

export function flowSteps(root: WrittenFlowState, edges: FlowEdge[], target: WrittenFlowState): Step[] {
  const steps: Step[] = [{ op: "goto", url: root.url }, { op: "expectStatus", max: 399 }];
  for (const e of edges) steps.push(e.kind === "submit" ? { op: "submit", locator: e.locator } : { op: "click", locator: e.locator });
  const expect = targetExpectation(target);
  if (expect) steps.push(expect);
  return steps;
}

export function deriveFlows(data: Pick<FlowsData, "states" | "edges">): DerivedFlow[] {
  const states = new Map((data.states as WrittenFlowState[]).map((s) => [s.id, s]));
  const roots = (data.states as WrittenFlowState[]).filter((s) => s.kind === "page" && (s.depth ?? 0) === 0);
  const out = new Map<string, FlowEdge[]>(); // state id → shortest edge path from a root
  const rootOf = new Map<string, string>();
  const queue: string[] = [];
  for (const r of roots) {
    out.set(r.id, []);
    rootOf.set(r.id, r.id);
    queue.push(r.id);
  }
  const usable = data.edges.filter((e) => e.status === "explored" && e.to && e.to !== e.from && states.has(e.to));
  while (queue.length) {
    const id = queue.shift()!;
    for (const e of usable) {
      if (e.from !== id || out.has(e.to!)) continue;
      out.set(e.to!, [...out.get(id)!, e]);
      rootOf.set(e.to!, rootOf.get(id)!);
      queue.push(e.to!);
    }
  }

  const derived: DerivedFlow[] = [];
  for (const [id, edges] of out) {
    const target = states.get(id)!;
    if (edges.length === 0) continue; // a root itself
    if (target.kind === "page" && (target.depth ?? 0) === 0) continue; // crawled page: link-reachable
    const root = states.get(rootOf.get(id)!)!;
    const steps = flowSteps(root, edges, target);
    const labels = edges.map((e) => e.label ?? e.locator);
    const flowId = `auto-${crypto.createHash("sha1").update(`${root.url}|${edges.map((e) => e.locator).join("|")}`).digest("hex").slice(0, 10)}`;
    let host = "";
    try {
      host = new URL(root.url).host;
    } catch {
      /* leave empty */
    }
    derived.push({
      flow: {
        id: flowId,
        name: `${pathOf(root.url)}: ${labels.join(" → ")}`,
        host,
        startUrl: root.url,
        steps,
        createdAt: new Date().toISOString(),
        source: "auto",
      },
      root,
      target,
      edges,
      hasSubmit: edges.some((e) => e.kind === "submit"),
    });
  }
  return derived;
}

export function stepsHaveSubmit(steps: Step[]): boolean {
  return steps.some((s) => s.op === "submit");
}

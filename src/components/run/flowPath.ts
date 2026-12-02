// Pure helpers for the map's flow edges and "Save path as flow": which edges are flow edges,
// which ones lead nowhere (skipped or failed), the shortest replayable path between two
// nodes, and the steps that replay it. No React, so it is unit-tested directly.
import type { GraphEdge, GraphNode, SiteGraph } from "@/lib/map/graph";
import type { Step } from "@/lib/steps/types";

export const isFlowEdge = (e: GraphEdge) => e.kind === "click" || e.kind === "submit";

/**
 * An edge whose action was not carried out (skipped as dangerous, over a limit, or failed).
 * The backend may give it no target, a target that is not a node, or its own source; the map
 * draws it to a small placeholder instead.
 */
export function isUnresolved(e: GraphEdge, nodeIds: Set<string>): boolean {
  if (e.status && e.status !== "explored") return !e.to || !nodeIds.has(e.to) || e.to === e.from;
  return !e.to || !nodeIds.has(e.to);
}

/** Edges a replay can follow: links, and flow edges that were explored and lead to another node. */
export function isTraversable(e: GraphEdge, nodeIds: Set<string>): boolean {
  if (e.status && e.status !== "explored") return false;
  return !!e.to && e.to !== e.from && nodeIds.has(e.from) && nodeIds.has(e.to);
}

/** Fewest-steps path (BFS). Among equal lengths, link edges are tried before clicks. */
export function shortestPath(graph: SiteGraph, startId: string, targetId: string): GraphEdge[] | null {
  if (startId === targetId) return [];
  const ids = new Set(graph.nodes.map((n) => n.id));
  if (!ids.has(startId) || !ids.has(targetId)) return null;
  const out = new Map<string, GraphEdge[]>();
  for (const e of graph.edges) {
    if (!isTraversable(e, ids)) continue;
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from)!.push(e);
  }
  for (const list of out.values()) list.sort((a, b) => Number(a.kind !== "link") - Number(b.kind !== "link"));
  const via = new Map<string, GraphEdge>();
  const seen = new Set([startId]);
  const queue = [startId];
  while (queue.length) {
    const id = queue.shift()!;
    for (const e of out.get(id) ?? []) {
      if (seen.has(e.to)) continue;
      seen.add(e.to);
      via.set(e.to, e);
      if (e.to === targetId) {
        const path: GraphEdge[] = [];
        let cur = targetId;
        while (cur !== startId) {
          const step = via.get(cur)!;
          path.unshift(step);
          cur = step.from;
        }
        return path;
      }
      queue.push(e.to);
    }
  }
  return null;
}

function cssString(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** The locator of the link on `from` that points at `to`: from the extracted elements, else by href. */
function linkLocator(from: GraphNode, to: GraphNode): string {
  const el = from.elements.find((x) => x.kind === "link" && x.href && (x.href === to.url || x.href.replace(/#.*$/, "") === to.url));
  if (el) return el.locator;
  return `a[href="${cssString(to.path)}"]`;
}

/** Fields typed before a submit; keys are field locators. Password-like values are never stored in flows. */
function fillSteps(e: GraphEdge): Step[] {
  return Object.entries(e.action?.input ?? {}).map(([locator, value]) => ({ op: "fill", locator, value }) as Step);
}

/** What to assert after arriving on a node. */
function arrivalSteps(node: GraphNode, prev: GraphNode): Step[] {
  if (node.kind === "modal") return [{ op: "expectVisible", locator: '[role="dialog"], [aria-modal="true"]' }];
  if (node.kind === "state") return [{ op: "expectUrl", template: node.urlTemplate || node.path }];
  if (node.url !== prev.url) return [{ op: "waitForLoad" }, { op: "expectUrl", template: node.urlTemplate || node.path }];
  return [];
}

/** Steps that replay `path` from the start node: open it, then one action (plus checks) per edge. */
export function stepsForPath(graph: SiteGraph, startId: string, path: GraphEdge[]): Step[] {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const start = byId.get(startId);
  if (!start) return [];
  const steps: Step[] = [{ op: "goto", url: start.url }, { op: "expectStatus", max: 399 }];
  for (const e of path) {
    const from = byId.get(e.from);
    const to = byId.get(e.to);
    if (!from || !to) continue;
    if (e.kind === "link") steps.push({ op: "click", locator: linkLocator(from, to) });
    else if (e.kind === "submit") steps.push(...fillSteps(e), { op: "submit", locator: e.action?.locator ?? "" });
    else steps.push({ op: "click", locator: e.action?.locator ?? "" });
    steps.push(...arrivalSteps(to, from));
  }
  return steps;
}

/** A default flow name: "Dashboard → Help dialog". */
export function defaultFlowName(start: GraphNode | undefined, target: GraphNode | undefined): string {
  const name = (n: GraphNode | undefined) => (n ? n.title || n.path : "?");
  return `${name(start)} → ${name(target)}`.slice(0, 80);
}

/** Human words for an edge status, used in details and tables. */
export const EDGE_STATUS_TEXT: Record<NonNullable<GraphEdge["status"]>, string> = {
  explored: "explored",
  "skipped-dangerous": "skipped: dangerous",
  "skipped-limit": "skipped: limit reached",
  failed: "failed",
};

export const DANGEROUS_EXPLANATION =
  "Not clicked: its label matches the dangerous-action list (sign out, delete, pay, place order…, plus the extra terms in Settings). Site Explorer never triggers these actions.";

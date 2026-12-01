// OWNER: dev B (Phase 3).
// The site-map snapshot for the report: graph.json laid out by Cytoscape (the same library
// the dashboard uses) in headless Chromium, exported as a PNG.
import fs from "fs";
import path from "path";
import type { SiteGraph } from "../../map/graph";
import { readGraph } from "../../map/outputs";
import { withOfflinePage } from "./browser";

export const GRAPH_IMAGE = "report/site-map.png";
const MAX_NODES = 250;
const WIDTH = 1600;
const HEIGHT = 1000;

export function cytoscapeScript(): string {
  return fs.readFileSync(path.join(process.cwd(), "node_modules", "cytoscape", "dist", "cytoscape.min.js"), "utf-8");
}

export interface GraphImageElements {
  nodes: { id: string; label: string; status: number; depth: number; root: boolean }[];
  edges: { id: string; source: string; target: string; tree: boolean }[];
}

function shortLabel(p: string): string {
  return p.length > 32 ? `${p.slice(0, 30)}…` : p;
}

/** The nodes and edges drawn: the shallowest MAX_NODES pages, navigation-chrome ("global") edges left out. */
export function graphImageElements(graph: SiteGraph): GraphImageElements {
  const kept = [...graph.nodes].sort((a, b) => a.depth - b.depth).slice(0, MAX_NODES);
  const ids = new Set(kept.map((n) => n.id));
  const minDepth = kept.length ? kept[0].depth : 0;
  return {
    nodes: kept.map((n) => ({ id: n.id, label: shortLabel(n.path || n.url), status: n.status, depth: n.depth, root: n.depth === minDepth })),
    edges: graph.edges
      .filter((e) => !e.global && e.from !== e.to && ids.has(e.from) && ids.has(e.to))
      .map((e) => ({ id: e.id, source: e.from, target: e.to, tree: e.tree })),
  };
}

/** Renders graph.json to <runDir>/report/site-map.png (Cytoscape in headless Chromium); returns the run-relative path or null. */
export async function renderGraphImage(runDir: string): Promise<string | null> {
  const graph = readGraph(runDir);
  if (!graph || graph.nodes.length === 0) return null;
  const elements = graphImageElements(graph);
  const script = cytoscapeScript();

  const b64 = await withOfflinePage(
    async (page) => {
      await page.setContent(
        `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#fff}#cy{width:${WIDTH}px;height:${HEIGHT}px}</style></head><body><div id="cy"></div></body></html>`
      );
      await page.addScriptTag({ content: script });
      return page.evaluate(async (els) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const cytoscape = (window as any).cytoscape;
        const tone = (status: number) => (status >= 400 || status === 0 ? "bad" : status >= 300 ? "warn" : "ok");
        const cy = cytoscape({
          container: document.getElementById("cy"),
          elements: [
            ...els.nodes.map((n) => ({ group: "nodes", data: { ...n, tone: tone(n.status) } })),
            ...els.edges.map((e) => ({ group: "edges", data: e })),
          ],
          style: [
            {
              selector: "node",
              style: {
                label: "data(label)",
                "background-color": "#2563eb",
                width: 18,
                height: 18,
                "font-size": 11,
                "font-family": "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
                color: "#1f2937",
                "text-valign": "bottom",
                "text-margin-y": 4,
                "text-background-color": "#ffffff",
                "text-background-opacity": 0.85,
                "text-background-padding": "1px",
              },
            },
            // Big maps: labels would pile up; the report's page table lists every page anyway.
            ...(els.nodes.length > 60 ? [{ selector: "node[!root]", style: { label: "" } }] : []),
            { selector: "node[?root]", style: { shape: "round-rectangle", width: 26, height: 26, "background-color": "#1e3a8a" } },
            { selector: "node[tone = 'warn']", style: { "background-color": "#b45309", shape: "diamond" } },
            { selector: "node[tone = 'bad']", style: { "background-color": "#b91c1c", shape: "triangle" } },
            { selector: "edge", style: { width: 1, "line-color": "#cbd5e1", "curve-style": "bezier", "target-arrow-shape": "triangle", "target-arrow-color": "#cbd5e1", "arrow-scale": 0.7 } },
            { selector: "edge[?tree]", style: { width: 1.6, "line-color": "#64748b", "target-arrow-color": "#64748b" } },
          ],
          userZoomingEnabled: false,
          userPanningEnabled: false,
          boxSelectionEnabled: false,
          autoungrabify: true,
        });
        const layout = cy.layout(
          els.nodes.length <= 60
            ? { name: "breadthfirst", directed: true, roots: cy.nodes("[?root]"), spacingFactor: 1.1, padding: 30, animate: false }
            : { name: "concentric", concentric: (n: { data(k: string): number }) => 100 - n.data("depth"), levelWidth: () => 1, minNodeSpacing: 18, padding: 30, animate: false }
        );
        const done = layout.promiseOn("layoutstop");
        layout.run();
        await done;
        cy.fit(undefined, 30);
        // At most 2400 px on the long side (sharp when the HTML downscales it to 1600), at most 3× zoom.
        const bb = cy.elements().boundingBox();
        const scale = Math.min(3, 2400 / Math.max(1, bb.w), 2400 / Math.max(1, bb.h));
        return cy.png({ output: "base64", full: true, scale, bg: "#ffffff" }) as string;
      }, elements);
    },
    { viewport: { width: WIDTH, height: HEIGHT } }
  );

  const out = path.join(runDir, GRAPH_IMAGE);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(b64, "base64"));
  return GRAPH_IMAGE;
}

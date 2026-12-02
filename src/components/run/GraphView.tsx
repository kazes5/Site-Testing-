"use client";

import { useEffect, useRef } from "react";
import type { SiteGraph } from "@/lib/map/graph";
import { isFlowEdge, isUnresolved } from "./flowPath";

// Section hues for node borders. No red here: red borders mean "page failed to load". The
// dark set is lightened so every border keeps >= 3:1 against --surface in that theme.
const PALETTE_LIGHT = ["#2f6f4e", "#3b5ba5", "#a8642a", "#7a4dbf", "#5a6b8c", "#2a7f8f", "#6b6b2a", "#b0447a"];
const PALETTE_DARK = ["#6cc495", "#9db5f0", "#e0a46a", "#c3a4f2", "#a3b2cf", "#6cc3d1", "#c4c46a", "#f08fbd"];

function isDark(): boolean {
  const forced = document.documentElement.getAttribute("data-theme");
  if (forced === "dark") return true;
  if (forced === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function sectionIndex(section: string): number {
  let h = 0;
  for (const c of section) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % PALETTE_LIGHT.length;
}

function short(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

/** Cytoscape can't read CSS variables, so the style is built from the computed tokens. */
function buildStyle(): any[] {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const surface = v("--surface", "#ffffff");
  const ink = v("--ink", "#1a1d23");
  return [
    {
      selector: "node",
      style: {
        shape: "round-rectangle",
        width: 130,
        height: 46,
        "background-color": surface,
        "border-width": 2,
        "border-color": "data(color)",
        label: "data(label)",
        "text-wrap": "wrap",
        "text-max-width": "120px",
        "text-valign": "center",
        "font-size": 10,
        color: ink,
      },
    },
    { selector: "node[?seed]", style: { "border-width": 4 } },
    { selector: "node[forms > 0]", style: { "background-color": v("--info-bg", surface) } },
    { selector: "node[?error]", style: { "border-color": v("--danger", "#a83b32"), "background-color": v("--danger-bg", surface) } },
    // Flows: a modal is a hexagon with a double border, a UI state an ellipse with a dashed border.
    { selector: 'node[kind = "modal"]', style: { shape: "hexagon", "border-style": "double", "border-width": 6, "background-color": v("--violet-bg", surface) } },
    { selector: 'node[kind = "state"]', style: { shape: "ellipse", "border-style": "dashed", "border-width": 3 } },
    // Placeholder target of an action that was not carried out (skipped or failed).
    {
      selector: 'node[kind = "skipped"]',
      style: { shape: "octagon", width: 110, height: 30, "border-style": "dashed", "border-width": 2, "border-color": v("--line-strong", "#8a877f"), "background-color": v("--surface-sunken", surface), "font-size": 9, color: v("--ink-dim", ink) },
    },
    { selector: 'node[kind = "skipped"][?dangerous]', style: { "border-color": v("--danger", "#a83b32"), "background-color": v("--danger-bg", surface), color: v("--danger", ink) } },
    { selector: "node:selected", style: { "border-color": v("--focus", ink), "border-width": 4 } },
    {
      selector: "edge",
      style: {
        width: 1.2,
        "line-color": v("--line-strong", "#8a877f"),
        "target-arrow-color": v("--line-strong", "#8a877f"),
        "target-arrow-shape": "triangle",
        "curve-style": "bezier",
        "arrow-scale": 0.7,
      },
    },
    { selector: "edge[!tree]", style: { "line-style": "dashed", "line-color": v("--line", "#d9d7d0"), "target-arrow-color": v("--line", "#d9d7d0") } },
    { selector: "edge[?global]", style: { "line-style": "dotted", opacity: 0.45 } },
    // Flow edges (clicks and submits): always dashed, coloured and labelled, unlike page links.
    {
      selector: "edge[?flow]",
      style: {
        width: 2,
        "line-style": "dashed",
        "line-dash-pattern": [6, 3],
        "line-color": v("--info", "#2c4f8f"),
        "target-arrow-color": v("--info", "#2c4f8f"),
        opacity: 1,
        label: "data(label)",
        "font-size": 8,
        color: ink,
        "text-background-color": surface,
        "text-background-opacity": 1,
        "text-background-padding": "2px",
        "loop-direction": "-45deg",
        "loop-sweep": "-60deg",
      },
    },
    {
      selector: 'edge[kind = "submit"]',
      style: { width: 2.6, "line-dash-pattern": [10, 4], "line-color": v("--violet", "#7a4dbf"), "target-arrow-color": v("--violet", "#7a4dbf"), "target-arrow-shape": "square" },
    },
    { selector: 'edge[status = "skipped-limit"], edge[status = "failed"]', style: { "line-dash-pattern": [2, 3], "line-color": v("--line-strong", "#8a877f"), "target-arrow-color": v("--line-strong", "#8a877f") } },
    {
      selector: 'edge[status = "skipped-dangerous"]',
      style: { "line-color": v("--danger", "#a83b32"), "target-arrow-color": v("--danger", "#a83b32"), "target-arrow-shape": "tee", color: v("--danger", "#a83b32") },
    },
    // An action with no visible change loops back to its own node; make the loop big enough to see.
    { selector: "edge:loop", style: { "control-point-step-size": 60 } },
    { selector: "edge:selected", style: { width: 4, "line-color": v("--focus", ink), "target-arrow-color": v("--focus", ink) } },
  ];
}

interface Props {
  graph: SiteGraph;
  showNavigation: boolean;
  selected: string | null;
  onSelect(id: string | null): void;
  selectedEdge?: string | null;
  onSelectEdge?(id: string | null): void;
}

const SKIP_PREFIX = "skipped:";

/** Interactive site map (Cytoscape). New pages are added in place as the crawl streams in. */
export default function GraphView({ graph, showNavigation, selected, onSelect, selectedEdge = null, onSelectEdge }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const cyRef = useRef<any>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onSelectEdgeRef = useRef(onSelectEdge);
  onSelectEdgeRef.current = onSelectEdge;
  const darkRef = useRef(false);

  const colorFor = (section: string) => (darkRef.current ? PALETTE_DARK : PALETTE_LIGHT)[sectionIndex(section)];

  useEffect(() => {
    let disposed = false;
    darkRef.current = isDark();
    import("cytoscape").then(({ default: cytoscape }) => {
      if (disposed || !container.current) return;
      cyRef.current = cytoscape({
        container: container.current,
        wheelSensitivity: 0.2,
        minZoom: 0.15,
        maxZoom: 3,
        style: buildStyle(),
      });
      cyRef.current.on("tap", "node", (e: any) => {
        const id: string = e.target.id();
        // A placeholder stands for its edge: open the edge's details.
        if (id.startsWith(SKIP_PREFIX)) onSelectEdgeRef.current?.(id.slice(SKIP_PREFIX.length));
        else onSelectRef.current(id);
      });
      cyRef.current.on("tap", "edge", (e: any) => onSelectEdgeRef.current?.(e.target.id()));
      cyRef.current.on("tap", (e: any) => {
        if (e.target === cyRef.current) onSelectRef.current(null);
      });
      sync();
    });

    // Rebuild colours when the theme changes (OS preference or a data-theme override).
    const retheme = () => {
      darkRef.current = isDark();
      const cy = cyRef.current;
      if (!cy) return;
      cy.batch(() => cy.nodes().forEach((n: any) => n.data("color", colorFor(n.data("section")))));
      cy.style(buildStyle()).update();
    };
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", retheme);
    const mo = new MutationObserver(retheme);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    return () => {
      disposed = true;
      mq.removeEventListener("change", retheme);
      mo.disconnect();
      cyRef.current?.destroy();
      cyRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sync = () => {
    const cy = cyRef.current;
    if (!cy) return;
    const seedId = graph.nodes.find((n) => n.depth === 0)?.id;
    const wanted = new Set<string>();
    let added = 0;
    cy.batch(() => {
      for (const n of graph.nodes) {
        wanted.add(n.id);
        const data = {
          id: n.id,
          label: `${short(n.title || n.path, 26)}\n${short(n.path, 28)}`,
          section: n.section,
          color: colorFor(n.section),
          seed: n.id === seedId,
          error: n.status >= 400 || n.status === 0,
          forms: n.forms.length,
          kind: n.kind ?? "page",
        };
        const existing = cy.getElementById(n.id);
        if (existing.nonempty()) existing.data(data);
        else {
          cy.add({ group: "nodes", data });
          added++;
        }
      }
      const nodeIds = new Set(graph.nodes.map((n) => n.id));
      for (const e of graph.edges) {
        if (e.global && !showNavigation) continue;
        if (!nodeIds.has(e.from)) continue;
        const flow = isFlowEdge(e);
        let target = e.to;
        if (isUnresolved(e, nodeIds)) {
          if (!flow) continue;
          // Draw the action to a small placeholder named after it.
          target = SKIP_PREFIX + e.id;
          wanted.add(target);
          const label = `${e.status === "skipped-dangerous" ? "⊘ " : e.status === "failed" ? "✗ " : "– "}${short(e.action?.label || e.action?.locator || e.kind, 22)}`;
          const data = { id: target, label, kind: "skipped", dangerous: e.status === "skipped-dangerous", section: "", color: colorFor("") };
          const existing = cy.getElementById(target);
          if (existing.nonempty()) existing.data(data);
          else {
            cy.add({ group: "nodes", data });
            added++;
          }
        }
        wanted.add(e.id);
        const data = {
          id: e.id,
          source: e.from,
          target,
          tree: e.tree,
          global: e.global,
          flow,
          kind: e.kind,
          status: e.status ?? "",
          label: flow ? short(e.action?.label || e.kind, 18) : "",
        };
        const existing = cy.getElementById(e.id);
        if (existing.empty()) cy.add({ group: "edges", data });
        else if (existing.data("target") !== target) {
          existing.remove();
          cy.add({ group: "edges", data });
        } else existing.data(data);
      }
      cy.elements().forEach((el: any) => {
        if (!wanted.has(el.id())) el.remove();
      });
    });
    if (added > 0 || cy.nodes().length <= 1) {
      cy.layout({ name: "breadthfirst", directed: true, roots: seedId ? [seedId] : undefined, spacingFactor: 1.05, padding: 20, animate: false }).run();
    }
  };

  useEffect(sync); // cheap diff; runs on every render with the latest graph

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.elements().unselect();
    if (selectedEdge) cy.getElementById(selectedEdge).select();
    else if (selected) cy.getElementById(selected).select();
  }, [selected, selectedEdge]);

  return (
    <div
      ref={container}
      className="graph-canvas"
      role="img"
      aria-label={`Site map with ${graph.nodes.length} pages and states. Use the page selector to open a page's details and its interactions; the Pages tab lists every page as a table.`}
    />
  );
}

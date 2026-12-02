// Site graph model (PLAN.md §5): pages as nodes, actions as edges. Pure TypeScript with no
// Node imports, so the dashboard builds the same graph live in the browser from crawl
// events that the server writes to graph.json at the end.
import type { ExtractData, FormRecord, ActionElement, FieldRecord } from "../extract/types";

export interface GraphPageInput {
  id: string;
  url: string;
  title: string;
  status: number;
  depth: number;
  urlTemplate?: string;
  foundVia?: string[];
  discoveredFrom?: string | null;
  screenshotFile?: string;
  links: string[];
}

export interface GraphNode {
  id: string;
  kind: "page" | "modal" | "state"; // modal/state: same URL, different UI state (flows action)
  url: string;
  path: string;
  urlTemplate: string;
  title: string;
  status: number;
  depth: number;
  section: string; // first path segment, "home" for "/"
  identity: "anonymous";
  foundVia: string[];
  discoveredFrom: string | null;
  screenshot: string | null; // relative to the run folder
  forms: FormRecord[];
  looseFields: FieldRecord[];
  elements: ActionElement[];
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  kind: "link" | "click" | "submit"; // click/submit edges come from the flows action
  /** flows edges: what was done and what happened (no field values for passwords). */
  action?: { label: string | null; locator: string; input?: Record<string, string> };
  result?: { urlChanged: boolean; modalOpened: boolean; domChanged: boolean; network: { method: string; url: string; status: number | null; blocked?: boolean }[] };
  status?: "explored" | "skipped-dangerous" | "skipped-limit" | "failed";
  tree: boolean; // the link through which the crawler first found the target
  global: boolean; // the target is linked from most pages (nav/footer)
}

export interface SiteGraph {
  version: 1;
  runId: string;
  seedUrl: string;
  origin: string;
  createdAt: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats: { pages: number; edges: number; forms: number; fields: number; sections: number };
}

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
}

export function sectionOf(url: string): string {
  try {
    const seg = new URL(url).pathname.split("/").filter(Boolean)[0];
    return seg ? decodeURIComponent(seg) : "home";
  } catch {
    return "other";
  }
}

export function buildSiteGraph(
  input: { runId: string; seedUrl: string; origin?: string; pages: GraphPageInput[] },
  extract?: ExtractData
): SiteGraph {
  const byUrl = new Map(input.pages.map((p) => [p.url, p]));
  const edges: GraphEdge[] = [];
  const inbound = new Map<string, Set<string>>();

  for (const p of input.pages) {
    for (const link of new Set(p.links)) {
      const target = byUrl.get(link);
      if (!target || target.id === p.id) continue;
      if (!inbound.has(target.id)) inbound.set(target.id, new Set());
      inbound.get(target.id)!.add(p.id);
      edges.push({ id: `${p.id}->${target.id}`, from: p.id, to: target.id, kind: "link", tree: target.discoveredFrom === p.id, global: false });
    }
  }
  // A target linked from more than half the pages is navigation chrome; its edges are
  // marked global so views can hide them (they'd otherwise dominate every layout).
  const n = input.pages.length;
  if (n >= 4) {
    for (const e of edges) {
      if (!e.tree && (inbound.get(e.to)?.size ?? 0) > n / 2) e.global = true;
    }
  }

  let forms = 0;
  let fields = 0;
  const nodes: GraphNode[] = input.pages.map((p) => {
    const s = extract?.pages[p.id];
    forms += s?.forms.length ?? 0;
    fields += (s?.forms.reduce((a, f) => a + f.fields.length, 0) ?? 0) + (s?.looseFields.length ?? 0);
    return {
      id: p.id,
      kind: "page",
      url: p.url,
      path: pathOf(p.url),
      urlTemplate: p.urlTemplate ?? pathOf(p.url),
      title: p.title,
      status: p.status,
      depth: p.depth,
      section: sectionOf(p.url),
      identity: "anonymous",
      foundVia: p.foundVia ?? [],
      discoveredFrom: p.discoveredFrom ?? null,
      screenshot: p.screenshotFile ?? null,
      forms: s?.forms ?? [],
      looseFields: s?.looseFields ?? [],
      elements: s?.elements ?? [],
    };
  });

  return {
    version: 1,
    runId: input.runId,
    seedUrl: input.seedUrl,
    origin: input.origin ?? (input.pages[0] ? new URL(input.pages[0].url).origin : ""),
    createdAt: new Date().toISOString(),
    nodes,
    edges,
    stats: { pages: nodes.length, edges: edges.length, forms, fields, sections: new Set(nodes.map((x) => x.section)).size },
  };
}

// ---------- exports ----------

function mermaidLabel(s: string): string {
  return s.replace(/"/g, "#quot;").replace(/[<>]/g, (c) => (c === "<" ? "#lt;" : "#gt;"));
}

/**
 * Mermaid flowchart grouped by top-level section. Readable rather than complete: the
 * discovery tree is drawn solid, other non-navigation links dotted, and very large maps are
 * truncated (graph.json and map.dot keep everything).
 */
export function toMermaid(graph: SiteGraph, opts: { maxNodes?: number; maxCrossLinks?: number } = {}): string {
  const maxNodes = opts.maxNodes ?? 60;
  const maxCross = opts.maxCrossLinks ?? 40;
  const shown = [...graph.nodes].sort((a, b) => a.depth - b.depth).slice(0, maxNodes);
  const alias = new Map(shown.map((nd, i) => [nd.id, `n${i}`]));
  const lines = ["flowchart LR"];
  const sections = new Map<string, typeof shown>();
  for (const nd of shown) {
    if (!sections.has(nd.section)) sections.set(nd.section, []);
    sections.get(nd.section)!.push(nd);
  }
  let s = 0;
  for (const [section, members] of sections) {
    lines.push(`  subgraph s${s++}["${mermaidLabel(section)}"]`);
    for (const nd of members) {
      const forms = nd.forms.length ? ` · ${nd.forms.length} form${nd.forms.length > 1 ? "s" : ""}` : "";
      lines.push(`    ${alias.get(nd.id)}["${mermaidLabel(nd.title || nd.path)}<br/><small>${mermaidLabel(nd.path)}${forms}</small>"]`);
    }
    lines.push("  end");
  }
  let cross = 0;
  for (const e of graph.edges) {
    const a = alias.get(e.from);
    const b = alias.get(e.to);
    if (!a || !b || e.global) continue;
    if (e.tree) lines.push(`  ${a} --> ${b}`);
    else if (cross < maxCross) {
      lines.push(`  ${a} -.-> ${b}`);
      cross++;
    }
  }
  if (graph.nodes.length > shown.length) lines.push(`  %% ${graph.nodes.length - shown.length} more pages not shown — see graph.json or map.dot`);
  return lines.join("\n") + "\n";
}

function dotId(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Graphviz DOT with every node and edge; render with `dot -Tsvg map.dot -o map.svg`. */
export function toDot(graph: SiteGraph): string {
  const lines = [
    "digraph site {",
    "  rankdir=LR;",
    '  graph [fontname="Helvetica"];',
    '  node [shape=box, style="rounded", fontname="Helvetica", fontsize=10];',
    '  edge [color="#555555"];',
  ];
  const sections = new Map<string, GraphNode[]>();
  for (const nd of graph.nodes) {
    if (!sections.has(nd.section)) sections.set(nd.section, []);
    sections.get(nd.section)!.push(nd);
  }
  let c = 0;
  for (const [section, members] of sections) {
    lines.push(`  subgraph cluster_${c++} {`, `    label=${dotId(section)};`);
    for (const nd of members) {
      const label = `${nd.title || nd.path}\\n${nd.path}${nd.forms.length ? `\\n${nd.forms.length} form(s)` : ""}`;
      lines.push(`    ${dotId(nd.id)} [label="${label.replace(/"/g, '\\"')}"${nd.status >= 400 ? ', color="red"' : ""}];`);
    }
    lines.push("  }");
  }
  for (const e of graph.edges) {
    const style = e.tree ? "" : e.global ? ' [style=dotted, color="#bbbbbb"]' : " [style=dashed]";
    lines.push(`  ${dotId(e.from)} -> ${dotId(e.to)}${style};`);
  }
  lines.push("}");
  return lines.join("\n") + "\n";
}

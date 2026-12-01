import { describe, expect, it } from "vitest";
import { buildSiteGraph, toDot, toMermaid } from "@/lib/map/graph";

const B = "https://x.com";
const page = (id: string, path: string, links: string[], from: string | null, depth = 1) => ({
  id,
  url: B + path,
  title: id === "home" ? 'Home "quoted"' : id,
  status: 200,
  depth,
  discoveredFrom: from,
  links: links.map((l) => B + l),
});

const pages = [
  page("home", "/", ["/a", "/b", "/c", "/contact"], null, 0),
  page("a", "/a", ["/", "/contact", "/a/deep"], "home"),
  page("b", "/b", ["/", "/contact"], "home"),
  page("c", "/c", ["/", "/contact"], "home"),
  page("contact", "/contact", ["/"], "home"),
  page("a-deep", "/a/deep", ["/", "/contact"], "a", 2),
];

describe("site graph", () => {
  const graph = buildSiteGraph({ runId: "run-1", seedUrl: B + "/", pages });

  it("builds link edges, the discovery tree and navigation (global) edges", () => {
    expect(graph.stats.pages).toBe(6);
    const tree = graph.edges.filter((e) => e.tree).map((e) => e.id);
    expect(tree.sort()).toEqual(["a->a-deep", "home->a", "home->b", "home->c", "home->contact"].sort());
    // every page links back to home and to /contact → navigation chrome
    expect(graph.edges.find((e) => e.id === "a->home")!.global).toBe(true);
    expect(graph.edges.find((e) => e.id === "b->contact")!.global).toBe(true);
    expect(graph.edges.find((e) => e.id === "home->contact")!.global).toBe(false); // tree edge
    expect(graph.nodes.find((n) => n.id === "a-deep")!.section).toBe("a");
  });

  it("exports Mermaid with escaped labels, sections and no navigation edges", () => {
    const mmd = toMermaid(graph);
    expect(mmd.startsWith("flowchart LR\n")).toBe(true);
    expect(mmd).toContain("#quot;quoted#quot;");
    expect(mmd).toContain('subgraph s0["home"]');
    expect(mmd).not.toMatch(/n\d+ -\.?-?> n0\b/); // nothing points back home (global)
    expect(toMermaid(graph, { maxNodes: 2 })).toContain("4 more pages not shown");
  });

  it("exports Graphviz DOT with every edge", () => {
    const dot = toDot(graph);
    expect(dot.startsWith("digraph site {")).toBe(true);
    expect(dot.match(/->/g)!.length).toBe(graph.edges.length);
    expect(dot).toContain('"a" -> "home" [style=dotted');
  });
});

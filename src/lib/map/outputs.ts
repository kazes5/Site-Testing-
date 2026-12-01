import fs from "fs";
import path from "path";
import type { ExtractData } from "../extract/types";
import type { Sitemap } from "../types";
import { buildSiteGraph, SiteGraph, toDot, toMermaid } from "./graph";

/** Builds the graph from sitemap.json (+ extract data when present) and writes graph.json, map.mmd, map.dot. */
export function writeMapOutputs(runDir: string, extract?: ExtractData): SiteGraph | null {
  const sitemapFile = path.join(runDir, "sitemap.json");
  if (!fs.existsSync(sitemapFile)) return null;
  const sitemap: Sitemap = JSON.parse(fs.readFileSync(sitemapFile, "utf-8"));
  const graph = buildSiteGraph(
    { runId: sitemap.runId, seedUrl: sitemap.seedUrl, origin: sitemap.origin, pages: sitemap.pages },
    extract
  );
  fs.writeFileSync(path.join(runDir, "graph.json"), JSON.stringify(graph, null, 2));
  fs.writeFileSync(path.join(runDir, "map.mmd"), toMermaid(graph));
  fs.writeFileSync(path.join(runDir, "map.dot"), toDot(graph));
  return graph;
}

export function readGraph(runDir: string): SiteGraph | null {
  const file = path.join(runDir, "graph.json");
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf-8")) : null;
}

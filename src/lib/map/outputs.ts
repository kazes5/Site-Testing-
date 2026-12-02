import fs from "fs";
import path from "path";
import type { FlowsData } from "../actions/results";
import type { ExtractData } from "../extract/types";
import type { Sitemap } from "../types";
import { buildSiteGraph, mergeFlows, SiteGraph, toDot, toMermaid } from "./graph";

function readResultData<T>(runDir: string, actionId: string): T | undefined {
  const file = path.join(runDir, "actions", actionId, "result.json");
  if (!fs.existsSync(file)) return undefined;
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")).data as T;
  } catch {
    return undefined;
  }
}

/**
 * Builds the graph from sitemap.json (+ extract data and the flows state graph when present)
 * and writes graph.json, map.mmd, map.dot. Extract and flows results are read from the run
 * folder when not passed in, so a later rebuild never drops them.
 */
export function writeMapOutputs(runDir: string, extract?: ExtractData, flows?: FlowsData): SiteGraph | null {
  const sitemapFile = path.join(runDir, "sitemap.json");
  if (!fs.existsSync(sitemapFile)) return null;
  const sitemap: Sitemap = JSON.parse(fs.readFileSync(sitemapFile, "utf-8"));
  let graph = buildSiteGraph(
    { runId: sitemap.runId, seedUrl: sitemap.seedUrl, origin: sitemap.origin, pages: sitemap.pages },
    extract ?? readResultData<ExtractData>(runDir, "extract")
  );
  const flowData = flows ?? readResultData<FlowsData>(runDir, "flows");
  if (flowData?.states && flowData.edges) graph = mergeFlows(graph, flowData);
  fs.writeFileSync(path.join(runDir, "graph.json"), JSON.stringify(graph, null, 2));
  fs.writeFileSync(path.join(runDir, "map.mmd"), toMermaid(graph));
  fs.writeFileSync(path.join(runDir, "map.dot"), toDot(graph));
  return graph;
}

export function readGraph(runDir: string): SiteGraph | null {
  const file = path.join(runDir, "graph.json");
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf-8")) : null;
}

import { NextRequest, NextResponse } from "next/server";
import { invalidRunId } from "@/lib/runs/http";
import { runDir } from "@/lib/runs/paths";
import { toDot, toMermaid } from "@/lib/map/graph";
import { readGraph } from "@/lib/map/outputs";

export const dynamic = "force-dynamic";

/** Site map export: ?format=json (default) | mermaid | dot, &download=1 for a file. */
export async function GET(req: NextRequest, { params }: { params: { runId: string } }) {
  const bad = invalidRunId(params.runId);
  if (bad) return bad;
  const graph = readGraph(runDir(params.runId));
  if (!graph) return NextResponse.json({ error: "The map is not ready yet" }, { status: 404 });

  const format = req.nextUrl.searchParams.get("format") ?? "json";
  const host = (() => {
    try {
      return new URL(graph.seedUrl).hostname.replace(/[^a-z0-9.-]/gi, "_");
    } catch {
      return "site";
    }
  })();
  const download = req.nextUrl.searchParams.get("download") === "1";
  const variants: Record<string, { body: string; type: string; ext: string }> = {
    json: { body: JSON.stringify(graph, null, 2), type: "application/json", ext: "json" },
    mermaid: { body: toMermaid(graph), type: "text/plain; charset=utf-8", ext: "mmd" },
    dot: { body: toDot(graph), type: "text/vnd.graphviz; charset=utf-8", ext: "dot" },
  };
  const v = variants[format];
  if (!v) return NextResponse.json({ error: "format must be json, mermaid or dot" }, { status: 400 });
  return new NextResponse(v.body, {
    headers: {
      "Content-Type": v.type,
      ...(download ? { "Content-Disposition": `attachment; filename="${host}-map.${v.ext}"` } : {}),
    },
  });
}

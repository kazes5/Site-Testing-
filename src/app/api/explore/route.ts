import { NextRequest } from "next/server";
import { newRunId, runDir as runDirFor } from "@/lib/runs/paths";
import { crawlSite } from "@/lib/crawler";
import { ExploreEvent } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { url, maxPages = 20, maxDepth = 2, includePatterns, excludePatterns, watch = false } = body;

  if (!url || typeof url !== "string") {
    return new Response("Missing url", { status: 400 });
  }

  const runId = newRunId();
  const runDir = runDirFor(runId);

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      const send = (event: ExploreEvent) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };

      send({ type: "run_started", runId });
      try {
        await crawlSite(
          { seedUrl: url, maxPages, maxDepth, includePatterns, excludePatterns, runDir, headless: !watch },
          send
        );
      } catch (err: any) {
        send({ type: "error", url, message: err?.message ?? String(err) });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}

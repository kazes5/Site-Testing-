import { NextRequest, NextResponse } from "next/server";
import { getRunManager } from "@/lib/runs";
import { invalidRunId } from "@/lib/runs/http";
import type { RunEvent, RunStatus } from "@/lib/runs/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const TERMINAL: RunStatus[] = ["completed", "completed_with_errors", "failed", "cancelled", "interrupted"];
/** How long the stream stays open after a run ends, waiting for report_ready. */
const REPORT_WAIT_MS = 3 * 60_000;
/** Runs that ended longer ago than this (or before reports existed) close right after the replay. */
const REPORT_STALE_MS = 5 * 60_000;

/**
 * Server-Sent Events for one run. Replays events.ndjson from ?since=<seq> (or the
 * Last-Event-ID header EventSource sends on reconnect), then streams live events. Once the
 * run has ended and its report_ready event has been sent (or after a bounded wait), sends
 * `event: end` and closes, so the browser's EventSource doesn't reconnect forever.
 */
export async function GET(req: NextRequest, { params }: { params: { runId: string } }) {
  const bad = invalidRunId(params.runId);
  if (bad) return bad;
  const manager = getRunManager();
  const run = manager.getRun(params.runId);
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });

  const sinceParam = req.nextUrl.searchParams.get("since") ?? req.headers.get("last-event-id") ?? "0";
  const since = Math.max(0, Number.parseInt(sinceParam, 10) || 0);
  const log = manager.eventLog(params.runId);
  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      let lastSent = since;
      let replaying = true;
      let lastTerminalSeq = 0; // seq of the latest terminal run_status sent
      let reportSeenAfterTerminal = false;
      let reportTimer: ReturnType<typeof setTimeout> | null = null;
      const pending: RunEvent[] = [];

      const close = () => {
        if (closed) return;
        closed = true;
        cleanup();
        try {
          controller.close();
        } catch {
          /* already closed by the client */
        }
      };
      const write = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          close();
        }
      };
      const end = () => {
        write("event: end\ndata: {}\n\n");
        close();
      };
      // After a run ends the report is built, then report_ready follows. Keep the stream open
      // for it (bounded), so live dashboards learn the report is ready without reconnecting.
      const awaitReport = () => {
        if (reportTimer) return;
        reportTimer = setTimeout(end, REPORT_WAIT_MS);
      };
      const send = (e: RunEvent) => {
        if (e.seq <= lastSent) return;
        lastSent = e.seq;
        write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`);
        if (e.type === "run_status") {
          if (TERMINAL.includes(e.status)) {
            lastTerminalSeq = e.seq;
            reportSeenAfterTerminal = false;
            if (!replaying) awaitReport();
          } else if (reportTimer) {
            // resumed: the run is active again
            clearTimeout(reportTimer);
            reportTimer = null;
          }
        }
        if (e.type === "report_ready" && e.seq > lastTerminalSeq) {
          reportSeenAfterTerminal = true;
          if (!replaying && lastTerminalSeq > 0) end();
        }
      };

      // Subscribe before replaying so no event can fall between the replay and the live tail.
      const unsubscribe = log.subscribe((e) => (replaying ? pending.push(e) : send(e)));
      const heartbeat = setInterval(() => write(": ping\n\n"), 15_000);
      cleanup = () => {
        unsubscribe();
        clearInterval(heartbeat);
        if (reportTimer) clearTimeout(reportTimer);
      };
      req.signal.addEventListener("abort", close);

      // Replay never closes on an intermediate terminal status (a resumed run has several).
      for (const e of log.readSince(since)) send(e);
      for (const e of pending) send(e);
      replaying = false;

      const current = manager.getRun(params.runId);
      if (!closed && current && TERMINAL.includes(current.status)) {
        const finishedLongAgo = current.finishedAt ? Date.now() - new Date(current.finishedAt).getTime() > REPORT_STALE_MS : true;
        if (reportSeenAfterTerminal || finishedLongAgo) end();
        else awaitReport();
      }
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

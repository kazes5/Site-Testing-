"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RunEvent, RunState } from "@/lib/runs/types";
import type { Finding } from "@/lib/actions/types";
import type { GraphPageInput } from "@/lib/map/graph";

export interface LivePage extends GraphPageInput {
  foundVia?: string[];
}

export interface LogLine {
  seq: number;
  ts: string;
  level: "info" | "warn" | "error";
  actionId?: string;
  message: string;
}

export interface LiveRun {
  run: RunState | null;
  pages: LivePage[];
  extracted: Record<string, { forms: number; fields: number; elements: number }>;
  logs: LogLine[];
  findings: Finding[];
  ended: boolean;
  error: string | null;
}

const TERMINAL = ["completed", "completed_with_errors", "failed", "cancelled", "interrupted"];

function apply(state: LiveRun, e: RunEvent): LiveRun {
  const run = state.run ? { ...state.run } : null;
  const updateAction = (id: string, patch: (a: any) => any) => {
    if (!run) return;
    run.actions = run.actions.map((a) => (a.id === id ? patch({ ...a }) : a));
  };
  switch (e.type) {
    case "run_status":
      if (run) {
        run.status = e.status;
        if (e.error) run.error = e.error;
        if (e.status === "running" && !run.startedAt) run.startedAt = e.ts;
        if (TERMINAL.includes(e.status)) run.finishedAt = e.ts;
      }
      return { ...state, run };
    case "action_status":
      updateAction(e.actionId, (a) => {
        a.status = e.status;
        if (e.status === "running" && !a.startedAt) a.startedAt = e.ts;
        if (["succeeded", "failed", "skipped", "cancelled"].includes(e.status)) a.finishedAt = e.ts;
        if (e.error) a.error = e.error;
        if (e.reason) a.skipReason = e.reason;
        return a;
      });
      return {
        ...state,
        run,
        logs:
          e.status === "failed" || e.status === "skipped"
            ? [...state.logs, { seq: e.seq, ts: e.ts, level: e.status === "failed" ? "error" : "warn", actionId: e.actionId, message: `${e.actionId} ${e.status}${e.error ? `: ${e.error}` : ""}${e.reason ? ` (${e.reason})` : ""}` }]
            : state.logs,
      };
    case "action_progress":
      updateAction(e.actionId, (a) => ({ ...a, progress: { done: e.done, total: e.total, message: e.message } }));
      return { ...state, run };
    case "action_summary":
      updateAction(e.actionId, (a) => ({ ...a, summary: e.summary }));
      return { ...state, run };
    case "log":
      return { ...state, logs: [...state.logs, { seq: e.seq, ts: e.ts, level: e.level, actionId: e.actionId, message: e.message }] };
    case "finding":
      return { ...state, findings: [...state.findings, e.finding] };
    case "action_event":
      if (e.name === "page_captured") {
        const page = e.data as LivePage;
        if (state.pages.some((p) => p.id === page.id)) return state;
        return { ...state, pages: [...state.pages, page] };
      }
      if (e.name === "page_extracted") {
        const d = e.data as { pageId: string; forms: number; fields: number; elements: number };
        return { ...state, extracted: { ...state.extracted, [d.pageId]: d } };
      }
      return state;
    default:
      return state;
  }
}

/**
 * Subscribes to a run's event stream (replayed from the start, then live) and folds it into
 * dashboard state. Events are applied in batches so a long replay renders once, not
 * thousands of times.
 */
export function useRunEvents(runId: string) {
  const [state, setState] = useState<LiveRun>({ run: null, pages: [], extracted: {}, logs: [], findings: [], ended: false, error: null });
  const queue = useRef<RunEvent[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [generation, setGeneration] = useState(0);

  const flush = useCallback(() => {
    timer.current = null;
    const batch = queue.current;
    queue.current = [];
    if (batch.length) setState((s) => batch.reduce(apply, s));
  }, []);

  const refetch = useCallback(async () => {
    const res = await fetch(`/api/runs/${runId}`);
    if (!res.ok) {
      setState((s) => ({ ...s, error: res.status === 404 ? "Run not found" : "Could not load the run" }));
      return;
    }
    const { run } = await res.json();
    setState((s) => ({ ...s, run }));
  }, [runId]);

  useEffect(() => {
    let source: EventSource | null = null;
    let cancelled = false;
    setState({ run: null, pages: [], extracted: {}, logs: [], findings: [], ended: false, error: null });
    refetch().then(() => {
      if (cancelled) return;
      source = new EventSource(`/api/runs/${runId}/events?since=0`);
      source.onmessage = (msg) => {
        queue.current.push(JSON.parse(msg.data));
        if (!timer.current) timer.current = setTimeout(flush, 120);
      };
      source.addEventListener("end", () => {
        source?.close();
        flush();
        refetch().then(() => setState((s) => ({ ...s, ended: true })));
      });
    });
    return () => {
      cancelled = true;
      source?.close();
      if (timer.current) clearTimeout(timer.current);
      queue.current = [];
    };
  }, [runId, refetch, flush, generation]);

  /** Re-subscribe from scratch, e.g. after Resume. */
  const reconnect = useCallback(() => setGeneration((g) => g + 1), []);
  return { ...state, refetch, reconnect };
}

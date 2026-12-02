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

/** The latest `report_ready` event since the run last (re)started. */
export interface ReportStatus {
  generatedAt: string;
  error?: string;
  seq: number;
  ts: string;
}

export interface LiveRun {
  run: RunState | null;
  pages: LivePage[];
  extracted: Record<string, { forms: number; fields: number; elements: number }>;
  logs: LogLine[];
  findings: Finding[];
  /** Latest report_ready for the current run attempt; null until one arrives, reset on Resume. */
  report: ReportStatus | null;
  /** True once the hook has looked past the run's terminal status for report_ready at least once. */
  reportChecked: boolean;
  /** True once the hook stopped waiting for report_ready (e.g. a run from before reports existed). */
  reportWaitOver: boolean;
  ended: boolean;
  error: string | null;
}

export const TERMINAL = ["completed", "completed_with_errors", "failed", "cancelled", "interrupted"];

/** Back-off between follow-up connections while waiting for report_ready (about 2 minutes in all). */
const FOLLOW_DELAYS_MS = [500, 1000, 1500, 2000, 3000, 4000, 5000, 8000, 10000, 10000, 15000, 15000, 15000, 15000];

const EMPTY: LiveRun = { run: null, pages: [], extracted: {}, logs: [], findings: [], report: null, reportChecked: false, reportWaitOver: false, ended: false, error: null };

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
      // A non-terminal status after a report means the run was resumed: that report is stale.
      return { ...state, run, report: TERMINAL.includes(e.status) ? state.report : null };
    case "report_ready":
      return { ...state, report: { generatedAt: e.generatedAt, error: e.error, seq: e.seq, ts: e.ts }, reportChecked: true };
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
 *
 * The server ends the stream at the run's terminal status, but the report is built after
 * that and announced by a later `report_ready` event. So once the stream ends without one,
 * the hook reconnects from the last event it saw a few times (backing off, about 2 minutes in
 * all) until it arrives; `reportWaitOver` turns true when it gives up.
 */
export function useRunEvents(runId: string) {
  const [state, setState] = useState<LiveRun>(EMPTY);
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
    let lastSeq = 0;
    let terminal = false;
    let reportSeen = false; // a report_ready after the latest (re)start of the run
    let follow = 0; // follow-up connections made while waiting for report_ready
    let followTimer: ReturnType<typeof setTimeout> | null = null;
    setState(EMPTY);

    const waitForReport = () => {
      if (cancelled || reportSeen) return;
      if (follow >= FOLLOW_DELAYS_MS.length) {
        setState((s) => ({ ...s, reportWaitOver: true }));
        return;
      }
      followTimer = setTimeout(() => open(lastSeq), FOLLOW_DELAYS_MS[follow++]);
    };

    const open = (since: number) => {
      if (cancelled) return;
      const es = new EventSource(`/api/runs/${runId}/events?since=${since}`);
      source = es;
      es.onmessage = (msg) => {
        const e = JSON.parse(msg.data) as RunEvent;
        lastSeq = Math.max(lastSeq, e.seq);
        if (e.type === "run_status") {
          terminal = TERMINAL.includes(e.status);
          if (!terminal) reportSeen = false;
        }
        if (e.type === "report_ready") reportSeen = true;
        queue.current.push(e);
        if (!timer.current) timer.current = setTimeout(flush, 120);
        // A follow-up stream stays open after replaying; once the report is in, nothing else is expected.
        if (e.type === "report_ready" && terminal && since > 0) {
          es.close();
          flush();
        }
      };
      es.addEventListener("end", () => {
        es.close();
        flush();
        terminal = true;
        refetch().then(() => {
          // A follow-up stream that ended means everything after the terminal status was seen.
          setState((s) => ({ ...s, ended: true, reportChecked: s.reportChecked || since > 0 }));
          waitForReport();
        });
      });
    };

    refetch().then(() => open(0));
    return () => {
      cancelled = true;
      source?.close();
      if (timer.current) clearTimeout(timer.current);
      if (followTimer) clearTimeout(followTimer);
      queue.current = [];
    };
  }, [runId, refetch, flush, generation]);

  /** Re-subscribe from scratch, e.g. after Resume. */
  const reconnect = useCallback(() => setGeneration((g) => g + 1), []);
  return { ...state, refetch, reconnect };
}

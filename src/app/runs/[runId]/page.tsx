"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { buildSiteGraph, SiteGraph } from "@/lib/map/graph";
import type { ExtractData } from "@/lib/extract/types";
import type { ActionResultResponse } from "@/lib/actions/results";
import type { DiscoverResult } from "@/lib/actions/builtin/discover";
import type { Sitemap } from "@/lib/types";
import type { ActionState } from "@/lib/runs/types";
import { useRunEvents } from "@/components/run/useRunEvents";
import { ExportsTab, FormsTab, LogTab, MapTab, NewTab, OverviewTab, PagesTab, fileUrl } from "@/components/run/tabs";
import { useActionResults } from "@/components/run/useActionResults";
import { ActionTab, FindingsTab, ReviewTab, SuiteTab, TestsTab, derive } from "@/components/run/resultTabs";
import { RunHealth } from "@/components/results";
import { reportAvailability, reportPageUrl } from "@/components/report/status";

// Fixed tabs plus "findings", "tests", "review", "suite" and "action:<id>" when present in the run.
type Tab = string;
const ACTIVE = ["queued", "running", "awaiting_input"];
const DONE_ACTION = ["succeeded", "failed", "skipped", "cancelled"];
const ICON: Record<string, string> = { pending: "○", running: "◐", awaiting_input: "⏸", succeeded: "✓", failed: "✗", skipped: "–", cancelled: "■" };

/** GET a JSON body typed as T, or null on any failure. */
async function getJson<T>(url: string): Promise<T | null> {
  try {
    const r = await fetch(url);
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

function elapsed(start?: string, end?: string, now = Date.now()): string {
  if (!start) return "not started";
  const s = Math.max(0, Math.round(((end ? new Date(end).getTime() : now) - new Date(start).getTime()) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

function actionFraction(a: ActionState): number {
  if (DONE_ACTION.includes(a.status)) return 1;
  if (a.status === "running" && a.progress?.total) return Math.min(1, a.progress.done / a.progress.total) * 0.95;
  return a.status === "running" ? 0.05 : 0;
}

function ActionRow({ a }: { a: ActionState }) {
  const frac = actionFraction(a);
  return (
    <li className={`timeline-item st-${a.status}`}>
      <div className="timeline-head">
        <span className="timeline-icon" aria-hidden>
          {ICON[a.status] ?? "○"}
        </span>
        <span className="timeline-label">{a.label}</span>
        <span className="timeline-status">{a.status.replace(/_/g, " ")}</span>
      </div>
      {a.status === "running" && (
        <>
          <div className="bar">
            <div className="bar-fill" style={{ width: `${Math.round(frac * 100)}%` }} />
          </div>
          <div className="timeline-msg mono-dim">
            {a.progress?.total ? `${a.progress.done}/${a.progress.total} · ` : ""}
            {a.progress?.message ?? "working…"}
          </div>
        </>
      )}
      {a.summary && (
        <ul className="timeline-metrics">
          {a.summary.metrics.slice(0, 4).map((m) => (
            <li key={m.label} className={m.tone ? `tone-${m.tone}` : ""}>
              <span>{m.label}</span> <strong>{m.value}</strong>
            </li>
          ))}
        </ul>
      )}
      {a.error && <div className="timeline-error">{a.error}</div>}
      {a.skipReason && <div className="timeline-msg mono-dim">Skipped: {a.skipReason}</div>}
      {a.autoIncluded && <div className="timeline-msg mono-dim">added as a prerequisite</div>}
    </li>
  );
}

export default function RunDashboard({ params }: { params: { runId: string } }) {
  const runId = params.runId;
  const router = useRouter();
  const live = useRunEvents(runId);
  const run = live.run;
  const [tab, setTab] = useState<Tab>("overview");
  const [now, setNow] = useState(Date.now());
  const [serverGraph, setServerGraph] = useState<SiteGraph | null>(null);
  const [discover, setDiscover] = useState<ActionResultResponse<DiscoverResult> | null>(null);
  const [extract, setExtract] = useState<ExtractData | null>(null);
  const [sitemap, setSitemap] = useState<Sitemap | null>(null);
  const [busy, setBusy] = useState(false);
  const slots = useActionResults(runId, run?.actions);

  const isActive = !!run && ACTIVE.includes(run.status);
  useEffect(() => {
    if (!isActive) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [isActive]);

  const statusOf = (id: string) => run?.actions.find((a) => a.id === id)?.status;
  const discoverStatus = statusOf("discover");
  const extractStatus = statusOf("extract");

  // Load the finished artifacts as each action completes.
  useEffect(() => {
    if (discoverStatus !== "succeeded") return;
    getJson<ActionResultResponse<DiscoverResult>>(`/api/runs/${runId}/actions/discover`).then(setDiscover);
    getJson<Sitemap>(fileUrl(runId, "sitemap.json")).then(setSitemap);
    getJson<SiteGraph>(`/api/runs/${runId}/graph`).then(setServerGraph);
  }, [runId, discoverStatus]);
  useEffect(() => {
    if (extractStatus !== "succeeded") return;
    getJson<ActionResultResponse<ExtractData>>(`/api/runs/${runId}/actions/extract`).then((d) => setExtract(d?.data ?? null));
    getJson<SiteGraph>(`/api/runs/${runId}/graph`).then(setServerGraph);
  }, [runId, extractStatus]);
  // The flows action merges its modal/state nodes and click/submit edges into graph.json.
  const flowsStatus = statusOf("flows");
  useEffect(() => {
    if (flowsStatus !== "succeeded") return;
    getJson<SiteGraph>(`/api/runs/${runId}/graph`).then(setServerGraph);
  }, [runId, flowsStatus]);

  // Live graph from streamed pages until the server's final graph.json (with forms) is ready.
  const liveGraph = useMemo(() => buildSiteGraph({ runId, seedUrl: run?.url ?? "", pages: live.pages }), [runId, run?.url, live.pages]);
  const graph = serverGraph && serverGraph.nodes.length >= live.pages.length ? serverGraph : liveGraph;
  const pageUrls = useMemo(() => Object.fromEntries(graph.nodes.map((n) => [n.id, n.url])), [graph]);
  const d = useMemo(() => (run ? derive(run, slots, live.findings) : null), [run, slots, live.findings]);

  // One polite live region announces status transitions (not every progress tick).
  const [announcement, setAnnouncement] = useState("");
  const [controlError, setControlError] = useState<string | null>(null);
  const prevStatus = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    if (!run) return;
    const prev = prevStatus.current;
    const next = new Map<string, string>(run.actions.map((a) => [a.id, a.status]));
    next.set("__run", run.status);
    prevStatus.current = next;
    if (!prev) return; // first load: nothing changed yet
    const messages: string[] = [];
    for (const a of run.actions) {
      if (prev.get(a.id) === a.status || a.status === "pending") continue;
      const metric = a.summary?.metrics[0];
      const words = a.status === "awaiting_input" ? "is waiting for your input" : a.status.replace(/_/g, " ");
      messages.push(`${a.label} ${words}${a.status === "succeeded" && metric ? `: ${metric.label} ${metric.value}` : ""}${a.error ? `: ${a.error}` : ""}.`);
    }
    if (prev.get("__run") !== run.status) messages.push(`Run ${run.status.replace(/_/g, " ")}.`);
    if (messages.length) setAnnouncement(messages.slice(-2).join(" "));
  }, [run]);

  // Announce a report_ready that arrives while the dashboard is open (not one replayed on load).
  const mountedAt = useRef(Date.now());
  const report = live.report;
  useEffect(() => {
    if (!report || new Date(report.ts).getTime() < mountedAt.current - 2000) return;
    setAnnouncement(report.error ? `The report could not be built: ${report.error}` : "The report is ready.");
  }, [report]);

  if (live.error) {
    return (
      <div className="app-shell">
        <div className="state-error" role="alert">
          <h3>Couldn&apos;t load this run</h3>
          <p>
            {live.error}. <Link href="/runs">Back to runs</Link>
          </p>
        </div>
      </div>
    );
  }
  if (!run)
    return (
      <div className="app-shell">
        <div className="state-loading" role="status">
          Loading run…
        </div>
      </div>
    );

  const overall = run.actions.length ? run.actions.reduce((a, x) => a + actionFraction(x), 0) / run.actions.length : 0;
  const canResume = ["interrupted", "failed", "cancelled", "completed_with_errors"].includes(run.status);

  const errorOf = async (res: Response) => (await res.json().catch(() => ({})))?.error ?? `The server answered ${res.status}`;
  async function post(path: string) {
    setBusy(true);
    setControlError(null);
    try {
      const res = await fetch(`/api/runs/${runId}/${path}`, { method: "POST" });
      if (!res.ok) setControlError(`Could not ${path} the run: ${await errorOf(res)}`);
      return res.ok;
    } catch (err) {
      setControlError(`Could not ${path} the run: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!confirm("Delete this run and all its files?")) return;
    setControlError(null);
    const res = await fetch(`/api/runs/${runId}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) router.push("/runs");
    else setControlError(`Could not delete the run: ${res ? await errorOf(res) : "request failed"}`);
  }

  const reportState = reportAvailability(run, live, now);
  const failedTests = d?.testTotals.reduce((a, t) => a + t.failed, 0) ?? 0;
  const tabs: { id: Tab; label: string }[] = [
    { id: "overview", label: "Overview" },
    ...(d?.hasFindingsTab ? [{ id: "findings", label: `Findings (${d.findings.length})` }] : []),
    ...(d?.hasTestsTab ? [{ id: "tests", label: `Tests${failedTests ? ` (${failedTests} failed)` : ""}` }] : []),
    ...(d?.viewTabs ?? []).map((a) => ({ id: `action:${a.id}`, label: a.label })),
    ...(d?.hasReview ? [{ id: "review", label: `Review${d.reviewWaiting ? " •" : ""}` }] : []),
    ...(d?.hasSuite ? [{ id: "suite", label: "Suite" }] : []),
    { id: "map", label: `Map (${graph.nodes.length})` },
    { id: "pages", label: "Pages" },
    { id: "forms", label: "Forms" },
    { id: "log", label: `Log${live.logs.some((l) => l.level !== "info") ? " •" : ""}` },
    { id: "exports", label: "Exports" },
  ];
  const current = tabs.some((t) => t.id === tab) ? tab : "overview";
  const viewAction = current.startsWith("action:") ? run.actions.find((a) => a.id === current.slice(7)) : undefined;
  const tabDomId = (id: string) => `tab-${id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
  // ARIA tabs: arrow keys move between tabs (selection follows focus), Home/End jump to the ends.
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = tabs.findIndex((t) => t.id === current);
    let j = -1;
    if (e.key === "ArrowRight") j = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft") j = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") j = 0;
    else if (e.key === "End") j = tabs.length - 1;
    if (j < 0) return;
    e.preventDefault();
    setTab(tabs[j].id);
    document.getElementById(tabDomId(tabs[j].id))?.focus();
  };

  return (
    <div className="app-shell wide">
      <div className="run-header">
        <div>
          <div className="run-title">
            <h1>{run.safety.host}</h1>
            <span className={`pill pill-${run.status}`}>
              {isActive && <span className="dot" />}
              {run.status.replace(/_/g, " ")}
            </span>
          </div>
          <div className="mono-dim">
            <a href={run.url} target="_blank" rel="noreferrer">
              {run.url}
              <NewTab />
            </a>{" "}
            · {elapsed(run.startedAt, run.finishedAt, now)} · {run.settings.headless ? "headless" : "visible browser"} · {run.safety.hostLabel}
            {run.safety.hostLabel === "production" ? ` (interactive actions ${run.safety.interactiveMode})` : ""}
          </div>
        </div>
        <div className="run-controls">
          {isActive && (
            <button className="secondary" disabled={busy} onClick={() => post("cancel")}>
              Cancel
            </button>
          )}
          {canResume && (
            <button className="secondary" disabled={busy} onClick={async () => (await post("resume")) && live.reconnect()}>
              Resume
            </button>
          )}
          {reportState === "building" && (
            <span className="mono-dim">Building report…</span>
          )}
          {(reportState === "ready" || reportState === "failed" || reportState === "unknown") && (
            <Link className="button-link rx-report-button" href={reportPageUrl(runId)}>
              Report
            </Link>
          )}
          <Link className="button-link" href={`/?from=${runId}`}>
            Re-run
          </Link>
          {!isActive && (
            <button className="link-button danger" onClick={remove}>
              Delete
            </button>
          )}
        </div>
      </div>
      <div className="bar big" role="progressbar" aria-valuenow={Math.round(overall * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Overall progress">
        <div className="bar-fill" style={{ width: `${Math.round(overall * 100)}%` }} />
      </div>
      {controlError && (
        <div className="state-error" role="alert">
          <p>{controlError}</p>
        </div>
      )}
      <p className="visually-hidden" role="status">
        {announcement}
      </p>
      {run.error && <div className="error-box">{run.error}</div>}
      {reportState === "failed" && (
        <div className="warning-box">
          <strong>The report could not be built.</strong> {live.report?.error} <Link href={reportPageUrl(runId)}>Open the report page to try again</Link>.
        </div>
      )}
      {d?.reviewWaiting && current !== "review" && (
        <div className="warning-box rx-review-banner" role="status">
          <span>
            <strong>The run is paused for your review.</strong> Check the AI-suggested test cases, then approve them to continue.
          </span>
          <button className="primary" onClick={() => setTab("review")}>
            Review test cases
          </button>
        </div>
      )}

      <div className="run-layout">
        <aside className="timeline panel">
          <h2>Actions</h2>
          <ol>
            {run.actions.map((a) => (
              <ActionRow key={a.id} a={a} />
            ))}
          </ol>
          <div className="attest mono-dim">Permission confirmed {new Date(run.safety.attestedAt).toLocaleString()}</div>
        </aside>
        <section className="panel run-main">
          <div className="tabs rx-tabs" role="tablist" aria-label="Run views" onKeyDown={onTabKey}>
            {tabs.map((t) => (
              <button
                key={t.id}
                id={tabDomId(t.id)}
                role="tab"
                type="button"
                aria-selected={current === t.id}
                aria-controls="run-tabpanel"
                tabIndex={current === t.id ? 0 : -1}
                className={current === t.id ? "active" : ""}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div id="run-tabpanel" role="tabpanel" aria-labelledby={tabDomId(current)} tabIndex={0} className="rx-tabpanel">
          {current === "overview" && (
            <OverviewTab runId={runId} live={live} graph={graph} discover={discover}>
              {d && (d.hasFindingsTab || d.hasTestsTab) && (
                <RunHealth findings={d.findings} tests={d.testTotals} failing={d.failing} onOpen={(t) => setTab(t)} />
              )}
            </OverviewTab>
          )}
          {current === "findings" && d && <FindingsTab runId={runId} d={d} pageUrls={pageUrls} />}
          {current === "tests" && d && <TestsTab runId={runId} d={d} run={run} />}
          {viewAction && d && <ActionTab key={viewAction.id} runId={runId} run={run} action={viewAction} slots={slots} d={d} pageUrls={pageUrls} />}
          {current === "review" && <ReviewTab runId={runId} run={run} slots={slots} onSubmitted={() => live.refetch()} />}
          {current === "suite" && d && <SuiteTab runId={runId} run={run} slots={slots} d={d} />}
          {current === "map" && <MapTab runId={runId} graph={graph} />}
          {current === "pages" && <PagesTab graph={graph} sitemap={sitemap} />}
          {current === "forms" && <FormsTab extract={extract} status={extractStatus} />}
          {current === "log" && <LogTab logs={live.logs} />}
          {current === "exports" && <ExportsTab runId={runId} ready={discoverStatus === "succeeded"} />}
          </div>
        </section>
      </div>
    </div>
  );
}

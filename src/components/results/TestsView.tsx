"use client";

import { useMemo, useState } from "react";
import type { TestRecord } from "@/lib/steps/types";
import { Segmented, StateEmpty, StateError, StateLoading, TestStatus, useFileUrl, NewTab } from "./common";
import { formatDuration, pathOf, plural, type TestSource } from "./types";

type StatusFilter = "all" | "failed" | "passed" | "skipped";

const ORDER: Record<TestRecord["status"], number> = { failed: 0, skipped: 1, passed: 2 };
const STEP_ICON: Record<string, string> = { passed: "✓", failed: "✗", skipped: "–" };

function counts(records: TestRecord[]) {
  return {
    passed: records.filter((r) => r.status === "passed").length,
    failed: records.filter((r) => r.status === "failed").length,
    skipped: records.filter((r) => r.status === "skipped").length,
  };
}

function Counts({ records }: { records: TestRecord[] }) {
  const c = counts(records);
  return (
    <span className="rx-test-counts">
      <span className="test-status passed">{c.passed} passed</span>
      <span className="test-status failed">{c.failed} failed</span>
      {c.skipped > 0 && <span className="test-status skipped">{c.skipped} skipped</span>}
    </span>
  );
}

function TestRow({ runId, r, showAction, actionLabels }: { runId: string; r: TestRecord; showAction: boolean; actionLabels: Record<string, string> }) {
  const [open, setOpen] = useState(false);
  const file = useFileUrl(runId);
  return (
    <details className="result-row rx-test" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        <TestStatus status={r.status} />
        {showAction && <span className="badge">{actionLabels[r.actionId] ?? r.actionId}</span>}
        <span className="desc">{r.title}</span>
        <span className="duration">{formatDuration(r.durationMs)}</span>
      </summary>
      {open && (
        <div className="result-detail">
          {r.steps.length > 0 ? (
            <ol className="step-list" aria-label="Steps">
              {r.steps.map((s) => (
                <li key={s.index} className={`rx-step ${s.status}`}>
                  <span className={`step-icon ${s.status}`} aria-hidden>
                    {STEP_ICON[s.status]}
                  </span>
                  <span className="rx-step-body">
                    <span className="visually-hidden">{s.status}: </span>
                    {s.title}
                    {s.durationMs > 0 && <span className="mono-dim"> · {formatDuration(s.durationMs)}</span>}
                    {s.error && <div className="step-error">{s.error}</div>}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="empty-hint">No step detail recorded.</p>
          )}
          {r.error && !r.steps.some((s) => s.error === r.error) && <div className="test-error">{r.error}</div>}
          {r.pageUrl && (
            <p className="mono-dim">
              Page:{" "}
              <a href={r.pageUrl} target="_blank" rel="noreferrer" className="break">
                {r.pageUrl}
                <NewTab />
              </a>
            </p>
          )}
          {r.screenshot && (
            <a href={file(r.screenshot)} target="_blank" rel="noreferrer" className="rx-shot-link">
              <img className="failure-screenshot rx-shot" src={file(r.screenshot)} alt={`Failure screenshot for ${r.title}`} loading="lazy" />
              <NewTab />
            </a>
          )}
        </div>
      )}
    </details>
  );
}

/**
 * Every test record (from any action's data.records, plus the exported suite run), grouped
 * by source action and page, with pass/fail/skip counts and a step-level drill-down.
 */
export function TestsView({
  runId,
  sources,
  loading,
  error,
  actionLabels = {},
  emptyText,
}: {
  runId: string;
  sources: TestSource[];
  loading?: boolean;
  error?: string | null;
  actionLabels?: Record<string, string>;
  emptyText?: string;
}) {
  const [status, setStatus] = useState<StatusFilter>("all");
  const [q, setQ] = useState("");
  const all = useMemo(() => sources.flatMap((s) => s.records), [sources]);
  const total = counts(all);

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return sources
      .map((s) => {
        const records = s.records
          .filter((r) => (status === "all" || r.status === status) && (!needle || `${r.title} ${r.pageUrl ?? ""} ${r.error ?? ""}`.toLowerCase().includes(needle)))
          .sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.title.localeCompare(b.title));
        const pages = new Map<string, TestRecord[]>();
        for (const r of records) {
          const key = r.pageUrl ?? r.pageId ?? "";
          if (!pages.has(key)) pages.set(key, []);
          pages.get(key)!.push(r);
        }
        // Pages with failures first.
        const pageList = Array.from(pages).sort(
          (a, b) => Number(b[1].some((r) => r.status === "failed")) - Number(a[1].some((r) => r.status === "failed")) || a[0].localeCompare(b[0])
        );
        return { source: s, records, pages: pageList };
      })
      .filter((s) => s.records.length > 0);
  }, [sources, status, q]);

  if (error) return <StateError>{error}</StateError>;
  if (loading && all.length === 0) return <StateLoading>Loading test results…</StateLoading>;
  if (all.length === 0) return <StateEmpty>{emptyText ?? "No test results yet."}</StateEmpty>;

  return (
    <div className="rx-tests">
      <div className="findings-toolbar">
        <Segmented<StatusFilter>
          label="Filter by status"
          value={status}
          onChange={setStatus}
          options={[
            { value: "all", label: `All ${all.length}` },
            { value: "failed", label: `Failed ${total.failed}` },
            { value: "passed", label: `Passed ${total.passed}` },
            { value: "skipped", label: `Skipped ${total.skipped}` },
          ]}
        />
        <input type="search" className="filter-input" placeholder="Search tests" aria-label="Search tests" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <p className="rx-count" aria-live="polite">
        <Counts records={all} />
      </p>
      {visible.length === 0 && <StateEmpty>No tests match these filters.</StateEmpty>}
      {visible.map(({ source, records, pages }) => (
        <section key={source.actionId} className="rx-test-source" aria-label={source.label}>
          <h3 className="sub-head rx-source-head">
            {source.label} <span className="mono-dim">· {plural(records.length, "test")}</span> <Counts records={source.records} />
          </h3>
          {pages.map(([page, list]) => (
            <div key={page} className="result-page-group">
              <div className="page-divider-row">{page ? (page.includes("://") ? pathOf(page) : page) : "Site-wide"}</div>
              {list.map((r) => (
                <TestRow key={r.id} runId={runId} r={r} showAction={r.actionId !== source.actionId} actionLabels={actionLabels} />
              ))}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

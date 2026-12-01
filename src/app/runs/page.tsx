"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

interface RunItem {
  runId: string;
  url: string;
  host: string;
  status: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  actions: { id: string; label: string; status: string }[];
  pages: number | null;
}

function duration(a?: string, b?: string): string {
  if (!a) return "—";
  const ms = (b ? new Date(b) : new Date()).getTime() - new Date(a).getTime();
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

export default function RunsPage() {
  const [runs, setRuns] = useState<RunItem[] | null>(null);
  const [filter, setFilter] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = () =>
    fetch("/api/runs")
      .then((r) => {
        if (!r.ok) throw new Error(`The server returned ${r.status}.`);
        return r.json();
      })
      .then((d) => {
        setRuns(d.runs);
        setLoadError(null);
      })
      .catch((err) => setLoadError(err?.message ?? String(err)));

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  async function remove(runId: string) {
    if (!confirm("Delete this run and all its files?")) return;
    const res = await fetch(`/api/runs/${runId}`, { method: "DELETE" });
    if (!res.ok) alert((await res.json()).error);
    load();
  }

  const shown = (runs ?? []).filter((r) => !filter || r.host.includes(filter.toLowerCase()) || r.url.includes(filter));

  return (
    <div className="app-shell">
      <div className="masthead">
        <h1>Runs</h1>
        <input type="search" className="filter-input" placeholder="Filter by host" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter runs by host" />
      </div>
      <section className="panel" aria-label="Run history">
        {loadError && (
          <div className="state-error" role="alert">
            <h3>Couldn&apos;t load runs</h3>
            <p>
              {loadError}{" "}
              <button className="link-button" onClick={load}>
                Retry
              </button>
            </p>
          </div>
        )}
        {runs === null ? (
          !loadError && (
            <div className="state-loading" role="status">
              Loading runs…
            </div>
          )
        ) : runs.length === 0 ? (
          <div className="state-empty">
            <h3>No runs yet</h3>
            <p>
              <Link href="/">Start a run</Link> to map a site and test it.
            </p>
          </div>
        ) : shown.length === 0 ? (
          <div className="state-empty" role="status">
            <h3>No runs match “{filter}”</h3>
            <p>
              <button className="link-button" onClick={() => setFilter("")}>
                Clear the filter
              </button>{" "}
              to see all {runs.length} runs.
            </p>
          </div>
        ) : (
          <div className="table-scroll" role="region" aria-label="Runs" tabIndex={0}>
          <table className="plan-table runs-table">
            <caption className="visually-hidden">
              {shown.length} run{shown.length === 1 ? "" : "s"}, newest first
            </caption>
            <thead>
              <tr>
                <th scope="col">Site</th>
                <th scope="col">Started</th>
                <th scope="col">Duration</th>
                <th scope="col">Actions</th>
                <th scope="col">Pages</th>
                <th scope="col">Status</th>
                <th scope="col">
                  <span className="visually-hidden">Run actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.runId}>
                  <td>
                    <Link href={`/runs/${r.runId}`} className="strong-link">
                      {r.host}
                    </Link>
                    <div className="mono-dim">{r.url}</div>
                  </td>
                  <td className="mono-dim">{new Date(r.createdAt).toLocaleString()}</td>
                  <td className="mono-dim">{duration(r.startedAt, r.finishedAt)}</td>
                  <td>{r.actions.map((a) => a.label).join(", ")}</td>
                  <td>{r.pages ?? "—"}</td>
                  <td>
                    <span className={`pill pill-${r.status}`}>
                      {["running", "queued", "awaiting_input"].includes(r.status) && <span className="dot" aria-hidden />}
                      {r.status.replace(/_/g, " ")}
                    </span>
                  </td>
                  <td>
                    <div className="row-actions">
                      <Link href={`/?from=${r.runId}`} aria-label={`Re-run ${r.host} (started ${new Date(r.createdAt).toLocaleString()})`}>
                        Re-run
                      </Link>
                      <button className="link-button danger" onClick={() => remove(r.runId)} aria-label={`Delete run for ${r.host} (started ${new Date(r.createdAt).toLocaleString()})`}>
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </section>
    </div>
  );
}

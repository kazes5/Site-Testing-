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

  const load = () =>
    fetch("/api/runs")
      .then((r) => r.json())
      .then((d) => setRuns(d.runs));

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
        <input className="filter-input" placeholder="Filter by host" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter by host" />
      </div>
      <section className="panel">
        {runs === null ? (
          <p className="empty-hint">Loading…</p>
        ) : shown.length === 0 ? (
          <p className="empty-hint">
            No runs yet. <Link href="/">Start one</Link>.
          </p>
        ) : (
          <table className="plan-table">
            <thead>
              <tr>
                <th>Site</th>
                <th>Started</th>
                <th>Duration</th>
                <th>Actions</th>
                <th>Pages</th>
                <th>Status</th>
                <th></th>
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
                    <span className={`pill pill-${r.status}`}>{r.status.replace(/_/g, " ")}</span>
                  </td>
                  <td className="row-actions">
                    <Link href={`/?from=${r.runId}`}>Re-run</Link>
                    <button className="link-button danger" onClick={() => remove(r.runId)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

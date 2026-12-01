"use client";

import { Fragment, useId, useMemo, useState } from "react";
import type { SmokeData, SmokePage } from "@/lib/actions/results";
import { Stat, StateEmpty, TableScroll, NewTab } from "./common";
import { pathOf, plural } from "./types";

function List({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="rx-list-block">
      <p className="rx-detail-head detail-label">
        {title} ({items.length})
      </p>
      <ul className="mono-list">
        {items.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
    </div>
  );
}

function issueCount(p: SmokePage): number {
  return p.consoleErrors.length + p.pageErrors.length + p.failedRequests.length + p.mixedContent.length + (p.status >= 400 || p.status === 0 ? 1 : 0);
}

/** Per-page smoke results: status, console/page errors, failed resources, mixed content. */
export function SmokeView({ data }: { data: SmokeData }) {
  const uid = useId();
  const [onlyFailing, setOnlyFailing] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const pages = useMemo(
    () => [...data.pages].sort((a, b) => Number(a.passed) - Number(b.passed) || issueCount(b) - issueCount(a) || a.url.localeCompare(b.url)),
    [data.pages]
  );
  if (pages.length === 0) return <StateEmpty>No pages were smoke-tested.</StateEmpty>;
  const failing = pages.filter((p) => !p.passed);
  const shown = onlyFailing ? failing : pages;
  const toggle = (id: string) => {
    const next = new Set(open);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOpen(next);
  };

  return (
    <div className="rx-view">
      <div className="stat-row">
        <Stat label="Pages checked" value={pages.length} />
        <Stat label="Pages failing" value={failing.length} tone={failing.length ? "bad" : "good"} />
        <Stat label="Console errors" value={pages.reduce((a, p) => a + p.consoleErrors.length, 0)} />
        <Stat label="Uncaught exceptions" value={pages.reduce((a, p) => a + p.pageErrors.length, 0)} />
        <Stat label="Failed resources" value={pages.reduce((a, p) => a + p.failedRequests.length, 0)} />
      </div>
      <label className="inline-check">
        <input type="checkbox" checked={onlyFailing} onChange={(e) => setOnlyFailing(e.target.checked)} /> Only failing pages ({failing.length})
      </label>
      {shown.length === 0 ? (
        <StateEmpty>Every page passed.</StateEmpty>
      ) : (
        <TableScroll label="Smoke results per page">
          <table className="plan-table rx-smoke-table">
            <thead>
              <tr>
                <th scope="col">Page</th>
                <th scope="col" className="rx-num">
                  Status
                </th>
                <th scope="col" className="rx-num">
                  Console errors
                </th>
                <th scope="col" className="rx-num">
                  Page errors
                </th>
                <th scope="col" className="rx-num">
                  Failed resources
                </th>
                <th scope="col" className="rx-num rx-hide-narrow">
                  Mixed content
                </th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => {
                const isOpen = open.has(p.pageId);
                const hasDetail = issueCount(p) > 0;
                const detailId = `${uid}-${p.pageId}`;
                return (
                  <Fragment key={p.pageId}>
                    <tr>
                      <td>
                        {hasDetail ? (
                          <button
                            type="button"
                            className="rx-row-toggle"
                            aria-expanded={isOpen}
                            aria-controls={isOpen ? detailId : undefined}
                            onClick={() => toggle(p.pageId)}
                          >
                            <span className="rx-caret" aria-hidden>
                              {isOpen ? "▾" : "▸"}
                            </span>
                            <span className="mono break">{pathOf(p.url)}</span>
                          </button>
                        ) : (
                          <span className="mono break rx-pad-caret">{pathOf(p.url)}</span>
                        )}
                      </td>
                      <td className={`mono rx-num ${p.status >= 400 || p.status === 0 ? "bad" : ""}`}>{p.status || "failed"}</td>
                      <td className={`mono rx-num ${p.consoleErrors.length ? "bad" : ""}`}>{p.consoleErrors.length}</td>
                      <td className={`mono rx-num ${p.pageErrors.length ? "bad" : ""}`}>{p.pageErrors.length}</td>
                      <td className={`mono rx-num ${p.failedRequests.length ? "bad" : ""}`}>{p.failedRequests.length}</td>
                      <td className={`mono rx-num rx-hide-narrow ${p.mixedContent.length ? "bad" : ""}`}>{p.mixedContent.length}</td>
                      <td>
                        <span className={`test-status ${p.passed ? "passed" : "failed"}`}>{p.passed ? "passed" : "failed"}</span>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="rx-detail-row">
                        <td colSpan={7}>
                          <div className="finding-detail" id={detailId}>
                            <p className="mono-dim">
                              <a href={p.url} target="_blank" rel="noreferrer" className="break">
                                {p.url}
                                <NewTab />
                              </a>
                            </p>
                            <List title="Uncaught exceptions" items={p.pageErrors} />
                            <List title="Console errors" items={p.consoleErrors} />
                            {p.failedRequests.length > 0 && (
                              <div className="rx-list-block">
                                <p className="rx-detail-head detail-label">Failed resources ({p.failedRequests.length})</p>
                                <TableScroll label={`Failed resources on ${pathOf(p.url)}`}>
                                  <table className="plan-table fields">
                                    <thead>
                                      <tr>
                                        <th scope="col">Status</th>
                                        <th scope="col">Type</th>
                                        <th scope="col">URL</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {p.failedRequests.map((r, i) => (
                                        <tr key={i}>
                                          <td className="mono bad">{r.status ?? r.error ?? "failed"}</td>
                                          <td className="mono">{r.resourceType}</td>
                                          <td className="mono break">
                                            {r.url}
                                            {r.status !== null && r.error ? <span className="mono-dim"> · {r.error}</span> : null}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </TableScroll>
                              </div>
                            )}
                            <List title="Mixed content (http:// on an https page)" items={p.mixedContent} />
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
      )}
      <p className="mono-dim">{plural(data.tests.length, "smoke test")} generated · see the Tests tab for step-level results.</p>
    </div>
  );
}

"use client";

import { useMemo, useState } from "react";
import type { LinkCheck, LinksData } from "@/lib/actions/results";
import { Segmented, Stat, StateEmpty, TableScroll, NewTab } from "./common";
import { pageLabel } from "./types";

type Scope = "all" | "internal" | "external";

function rank(l: LinkCheck): number {
  if (!l.ok) return 0;
  if (l.redirectChain.length > 1) return 1;
  if (l.redirectChain.length > 0) return 2;
  if (l.checkedWith === "skipped") return 3;
  return 4;
}

function StatusCell({ l }: { l: LinkCheck }) {
  if (l.checkedWith === "skipped") return <span className="mono-dim">skipped</span>;
  if (l.status === null) return <span className="mono bad">{l.error ?? "failed"}</span>;
  return (
    <span className={`mono ${l.ok ? "" : "bad"}`}>
      {l.status}
      {l.error ? <span className="mono-dim"> · {l.error}</span> : null}
    </span>
  );
}

function FoundOn({ ids, pageUrls }: { ids: string[]; pageUrls?: Record<string, string> }) {
  if (ids.length === 0) return <span className="mono-dim">—</span>;
  const labels = ids.map((id) => ({ id, label: pageLabel(id, undefined, pageUrls), url: pageUrls?.[id] }));
  const link = (x: (typeof labels)[number]) =>
    x.url ? (
      <a href={x.url} target="_blank" rel="noreferrer" className="mono break">
        {x.label}
        <NewTab />
      </a>
    ) : (
      <span className="mono">{x.label}</span>
    );
  if (labels.length <= 3) {
    return (
      <ul className="rx-plain-list">
        {labels.map((x) => (
          <li key={x.id}>{link(x)}</li>
        ))}
      </ul>
    );
  }
  return (
    <details className="rx-inline-details">
      <summary>{labels.length} pages</summary>
      <ul className="rx-plain-list">
        {labels.map((x) => (
          <li key={x.id}>{link(x)}</li>
        ))}
      </ul>
    </details>
  );
}

/** Link check results: broken first, with status, redirect chain and the pages each link is on. */
export function LinksView({ data, pageUrls }: { data: LinksData; pageUrls?: Record<string, string> }) {
  const [scope, setScope] = useState<Scope>("all");
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [q, setQ] = useState("");
  const links = useMemo(() => [...data.links].sort((a, b) => rank(a) - rank(b) || a.url.localeCompare(b.url)), [data.links]);
  const shown = links.filter(
    (l) =>
      (scope === "all" || (scope === "external") === l.external) &&
      (!problemsOnly || rank(l) < 2) &&
      (!q || l.url.toLowerCase().includes(q.toLowerCase()) || (l.finalUrl ?? "").toLowerCase().includes(q.toLowerCase()))
  );
  const external = links.filter((l) => l.external).length;

  if (links.length === 0) return <StateEmpty>No links were found on the mapped pages.</StateEmpty>;

  return (
    <div className="rx-view">
      <div className="stat-row">
        <Stat label="Links checked" value={data.checked} />
        <Stat label="Broken" value={data.broken} tone={data.broken ? "bad" : "good"} />
        <Stat label="Redirects" value={data.redirects} tone={data.redirects ? "warn" : undefined} />
        <Stat label="External" value={data.checkExternal ? external : "not checked"} />
      </div>
      {!data.checkExternal && <p className="mono-dim">External links were not checked (turn on “Check external” in the action options).</p>}
      <div className="findings-toolbar">
        <Segmented<Scope>
          label="Link scope"
          value={scope}
          onChange={setScope}
          options={[
            { value: "all", label: `All ${links.length}` },
            { value: "internal", label: `Internal ${links.length - external}` },
            { value: "external", label: `External ${external}` },
          ]}
        />
        <label className="inline-check">
          <input type="checkbox" checked={problemsOnly} onChange={(e) => setProblemsOnly(e.target.checked)} /> Broken and multi-hop redirects only
        </label>
        <input type="search" className="filter-input" placeholder="Filter links" aria-label="Filter links" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {shown.length === 0 ? (
        <StateEmpty>No links match these filters.</StateEmpty>
      ) : (
        <TableScroll label="Link check results">
          <table className="plan-table rx-links-table">
            <thead>
              <tr>
                <th scope="col">Link</th>
                <th scope="col">Status</th>
                <th scope="col">Redirect chain</th>
                <th scope="col">Found on</th>
                <th scope="col" className="rx-hide-narrow">
                  Checked with
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((l) => (
                <tr key={l.url} className={l.ok ? (l.redirectChain.length > 1 ? "rx-row-warn" : "") : "rx-row-bad"}>
                  <td>
                    <a href={l.url} target="_blank" rel="noreferrer" className="mono break">
                      {l.url}
                      <NewTab />
                    </a>
                    {l.external && <span className="badge rx-ml">external</span>}
                    {!l.ok && <span className="test-status failed rx-ml">broken</span>}
                  </td>
                  <td>
                    <StatusCell l={l} />
                  </td>
                  <td>
                    {l.redirectChain.length === 0 ? (
                      <span className="mono-dim">—</span>
                    ) : (
                      <ol className="rx-chain" aria-label={`${l.redirectChain.length} redirect hop(s)`}>
                        {l.redirectChain.map((hop, i) => (
                          <li key={i} className="mono break">
                            {hop}
                          </li>
                        ))}
                        <li className="mono break rx-chain-final">{l.finalUrl ?? "(failed)"}</li>
                      </ol>
                    )}
                  </td>
                  <td>
                    <FoundOn ids={l.foundOn} pageUrls={pageUrls} />
                  </td>
                  <td className="mono-dim rx-hide-narrow">{l.checkedWith}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </div>
  );
}

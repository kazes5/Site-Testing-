"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import type { SiteGraph, GraphNode } from "@/lib/map/graph";
import type { ExtractData, FieldRecord } from "@/lib/extract/types";
import type { Sitemap, SkippedUrl } from "@/lib/types";
import type { LiveRun, LogLine } from "./useRunEvents";
import { NewTab, StateEmpty, StateError, StateLoading } from "@/components/results/common";

export { NewTab };

const GraphView = dynamic(() => import("./GraphView"), { ssr: false, loading: () => <div className="graph-canvas" /> });

export const fileUrl = (runId: string, rel: string) => `/api/runs/${runId}/files/${rel.split("/").map(encodeURIComponent).join("/")}`;

// ---------- Overview ----------

export function OverviewTab({ runId, live, graph, discover, children }: { runId: string; live: LiveRun; graph: SiteGraph; discover: any; children?: ReactNode }) {
  const extractedTotals = Object.values(live.extracted).reduce(
    (a, x) => ({ forms: a.forms + x.forms, fields: a.fields + x.fields }),
    { forms: 0, fields: 0 }
  );
  const errors = live.logs.filter((l) => l.level !== "info").length;
  const stats = [
    { label: "Pages mapped", value: live.pages.length },
    { label: "Links between pages", value: graph.edges.filter((e) => !e.global).length },
    { label: "Forms", value: extractedTotals.forms },
    { label: "Fields", value: extractedTotals.fields },
    { label: "Warnings & errors", value: errors },
  ];
  const d = discover?.data;
  return (
    <div>
      <div className="stat-row">
        {stats.map((s) => (
          <div className="stat" key={s.label}>
            <div className="stat-value">{s.value}</div>
            <div className="stat-label">{s.label}</div>
          </div>
        ))}
      </div>
      {children}
      {d && (
        <div className="discovery-box">
          <strong>Discovery sources:</strong> robots.txt {d.discovery.robots?.found ? `found (${d.discovery.robots.disallowRules} disallow rule(s)${d.discovery.robots.respected ? ", respected" : ", ignored"})` : "not found"} ·{" "}
          {d.discovery.sitemaps.filter((s: any) => s.kind !== "error").length} sitemap file(s) listing {d.discovery.sitemapUrls} URL(s) on this site
          {d.discovery.sitemapTruncated ? " (truncated)" : ""} · {d.pagesFromSitemap} mapped page(s) found via the sitemap · {d.skippedCount} URL(s) not crawled
        </div>
      )}
      <h3 className="sub-head">Pages</h3>
      {live.pages.length === 0 ? (
        <StateLoading>Waiting for the first page…</StateLoading>
      ) : (
        <div className="sitemap-grid">
          {[...live.pages].reverse().slice(0, 24).map((p) => (
            <div className="page-card" key={p.id}>
              {p.screenshotFile && <img src={fileUrl(runId, p.screenshotFile)} alt={`Screenshot of ${p.title || p.url}`} loading="lazy" />}
              <div className="meta">
                <div className="title">{p.title || p.id}</div>
                <div className="url">{new URL(p.url).pathname + new URL(p.url).search}</div>
              </div>
            </div>
          ))}
        </div>
      )}
      {live.pages.length > 24 && <p className="empty-hint">Showing the 24 most recent of {live.pages.length} pages — see the Pages tab for all.</p>}
    </div>
  );
}

// ---------- Map ----------

function NodeDetails({ runId, node, graph }: { runId: string; node: GraphNode; graph: SiteGraph }) {
  const from = node.discoveredFrom ? graph.nodes.find((n) => n.id === node.discoveredFrom) : null;
  const fields = node.forms.reduce((a, f) => a + f.fields.length, 0) + node.looseFields.length;
  return (
    <section className="node-details" aria-label="Page details" aria-live="polite">
      {node.screenshot && <img src={fileUrl(runId, node.screenshot)} alt={`Screenshot of ${node.title || node.path}`} />}
      <h3>{node.title || node.path}</h3>
      <a href={node.url} target="_blank" rel="noreferrer" className="mono-dim break">
        {node.url}
        <NewTab />
      </a>
      <dl>
        <dt>Status</dt>
        <dd className={node.status >= 400 || node.status === 0 ? "bad" : ""}>{node.status || "failed"}</dd>
        <dt>Depth</dt>
        <dd>{node.depth}</dd>
        <dt>Template</dt>
        <dd className="mono">{node.urlTemplate}</dd>
        <dt>Found via</dt>
        <dd>{node.foundVia.join(", ") || "—"}</dd>
        <dt>First linked from</dt>
        <dd>{from ? from.title || from.path : "—"}</dd>
        <dt>Forms / fields</dt>
        <dd>
          {node.forms.length} / {fields}
        </dd>
        <dt>Links out</dt>
        <dd>{graph.edges.filter((e) => e.from === node.id).length}</dd>
      </dl>
    </section>
  );
}

export function MapTab({ runId, graph }: { runId: string; graph: SiteGraph }) {
  const [showNav, setShowNav] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const node = graph.nodes.find((n) => n.id === selected) ?? null;
  const navCount = graph.edges.filter((e) => e.global).length;
  if (graph.nodes.length === 0) return <StateEmpty>The map appears here as pages are discovered.</StateEmpty>;
  return (
    <div>
      <div className="map-toolbar">
        <span className="empty-hint">
          {graph.nodes.length} pages · solid = how the crawler first found a page · dashed = other links
        </span>
        <label className="rx-select">
          <span>Show details for page</span>
          <select value={selected ?? ""} onChange={(e) => setSelected(e.target.value || null)}>
            <option value="">(none)</option>
            {[...graph.nodes]
              .sort((a, b) => a.path.localeCompare(b.path))
              .map((n) => (
                <option key={n.id} value={n.id}>
                  {n.path}
                  {n.title ? ` — ${n.title}` : ""}
                </option>
              ))}
          </select>
        </label>
        <label className="inline-check">
          <input type="checkbox" checked={showNav} onChange={(e) => setShowNav(e.target.checked)} /> Show navigation links ({navCount})
        </label>
      </div>
      <div className="map-layout">
        <GraphView graph={graph} showNavigation={showNav} selected={selected} onSelect={setSelected} />
        {node ? (
          <NodeDetails runId={runId} node={node} graph={graph} />
        ) : (
          <section className="node-details empty-hint" aria-label="Page details" aria-live="polite">
            Click a page on the map, or choose one above, to see its details.
          </section>
        )}
      </div>
    </div>
  );
}

// ---------- Pages ----------

const REASON_LABEL: Record<string, string> = {
  robots: "Disallowed by robots.txt",
  filtered: "Excluded by path filters",
  "template-limit": "Template sample limit reached",
  "max-depth": "Beyond max depth",
  "max-pages": "Max pages reached",
  error: "Failed to load",
  "off-origin": "Other site",
  dangerous: "Not followed: matches the dangerous-action list (e.g. sign out, delete)",
};

export function PagesTab({ graph, sitemap }: { graph: SiteGraph; sitemap: Sitemap | null }) {
  const [q, setQ] = useState("");
  const rows = graph.nodes.filter((n) => !q || n.url.toLowerCase().includes(q.toLowerCase()) || n.title.toLowerCase().includes(q.toLowerCase()));
  const skippedByReason = useMemo(() => {
    const m = new Map<string, SkippedUrl[]>();
    for (const s of sitemap?.skipped ?? []) {
      if (!m.has(s.reason)) m.set(s.reason, []);
      m.get(s.reason)!.push(s);
    }
    return m;
  }, [sitemap]);
  return (
    <div>
      <input className="filter-input" placeholder="Filter pages" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter pages" />
      <div className="table-scroll" role="region" aria-label="Pages" tabIndex={0}>
      <table className="plan-table">
        <thead>
          <tr>
            <th scope="col">Page</th>
            <th scope="col">Status</th>
            <th scope="col">Depth</th>
            <th scope="col">Template</th>
            <th scope="col">Found via</th>
            <th scope="col">Forms</th>
            <th scope="col">Fields</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((n) => (
            <tr key={n.id}>
              <td>
                <div className="strong">{n.title || "(no title)"}</div>
                <a className="mono-dim break" href={n.url} target="_blank" rel="noreferrer">
                  {n.path}
                  <NewTab />
                </a>
              </td>
              <td className={n.status >= 400 || n.status === 0 ? "bad mono" : "mono"}>{n.status || "failed"}</td>
              <td className="mono">{n.depth}</td>
              <td className="mono-dim">{n.urlTemplate}</td>
              <td>{n.foundVia.map((v) => <span key={v} className="badge via">{v}</span>)}</td>
              <td className="mono">{n.forms.length || ""}</td>
              <td className="mono">{n.forms.reduce((a, f) => a + f.fields.length, 0) + n.looseFields.length || ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      {sitemap && (sitemap.skippedCount ?? 0) > 0 && (
        <>
          <h3 className="sub-head">Found but not crawled ({sitemap.skippedCount})</h3>
          {[...skippedByReason].map(([reason, list]) => (
            <details key={reason} className="skipped-group">
              <summary>
                {REASON_LABEL[reason] ?? reason} — {list.length}
              </summary>
              <ul className="mono-list">
                {list.slice(0, 100).map((s) => (
                  <li key={s.url + reason}>
                    {s.url}
                    {s.detail ? <span className="mono-dim"> · {s.detail}</span> : null}
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </>
      )}
    </div>
  );
}

// ---------- Forms ----------

function constraintText(f: FieldRecord): string {
  const c = f.constraints;
  const parts: string[] = [];
  if (c.minLength !== undefined) parts.push(`min ${c.minLength} chars`);
  if (c.maxLength !== undefined) parts.push(`max ${c.maxLength} chars`);
  if (c.min !== undefined) parts.push(`≥ ${c.min}`);
  if (c.max !== undefined) parts.push(`≤ ${c.max}`);
  if (c.pattern) parts.push(`pattern ${c.pattern}`);
  if (c.options) parts.push(`${c.options.length} options`);
  if (c.autocomplete) parts.push(`autocomplete=${c.autocomplete}`);
  return parts.join(" · ");
}

function FieldsTable({ fields, label }: { fields: FieldRecord[]; label: string }) {
  return (
    <div className="table-scroll" role="region" aria-label={label} tabIndex={0}>
    <table className="plan-table fields">
      <thead>
        <tr>
          <th scope="col">Label</th>
          <th scope="col">Name</th>
          <th scope="col">Type</th>
          <th scope="col">Required</th>
          <th scope="col">Constraints</th>
          <th scope="col">Locator</th>
        </tr>
      </thead>
      <tbody>
        {fields.map((f, i) => (
          <tr key={f.locator + i} className={f.visible ? "" : "dim"}>
            <td>{f.label ?? <span className="mono-dim">(no label)</span>}</td>
            <td className="mono">{f.name ?? ""}</td>
            <td className="mono">{f.type}</td>
            <td>{f.required ? "yes" : ""}</td>
            <td className="mono-dim">{constraintText(f)}</td>
            <td className="mono-dim">{f.locator}</td>
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

export function FormsTab({ extract, status }: { extract: ExtractData | null; status: string | undefined }) {
  if (!status) return <StateEmpty>Add “Extract fields, buttons & actions” to a run to inventory forms.</StateEmpty>;
  if (!extract)
    return status === "failed" ? (
      <StateError>Extraction failed — see the Log tab.</StateError>
    ) : (
      <StateLoading>The form inventory appears when the crawl finishes.</StateLoading>
    );
  const pages = Object.entries(extract.pages).filter(([, p]) => p.forms.length || p.looseFields.length);
  if (pages.length === 0) return <StateEmpty>No forms or input fields were found on the mapped pages.</StateEmpty>;
  return (
    <div>
      <p className="empty-hint">
        {extract.totals.forms} form(s), {extract.totals.fields} field(s) across {pages.length} page(s). Field values are never recorded.
      </p>
      {pages.map(([id, p]) => (
        <div key={id} className="form-page">
          <div className="page-divider-row">{p.url}</div>
          {p.forms.map((f) => (
            <div key={f.id} className="form-block">
              <div className="form-head">
                <span className="badge method">{f.method}</span> <span className="mono">{f.action}</span>
                <span className="mono-dim">
                  {" "}
                  · {f.locator}
                  {f.hiddenFieldCount ? ` · ${f.hiddenFieldCount} hidden field(s)` : ""}
                  {f.submit ? ` · submit: ${f.submit.label ?? f.submit.locator}` : " · no submit button"}
                </span>
              </div>
              {f.fields.length ? <FieldsTable fields={f.fields} label={`Fields of form ${f.name ?? f.id} on ${p.url}`} /> : <p className="empty-hint">No visible fields.</p>}
            </div>
          ))}
          {p.looseFields.length > 0 && (
            <div className="form-block">
              <div className="form-head">Inputs outside any form</div>
              <FieldsTable fields={p.looseFields} label={`Inputs outside any form on ${p.url}`} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// ---------- Log ----------

export function LogTab({ logs }: { logs: LogLine[] }) {
  const [level, setLevel] = useState<"all" | "warn">("all");
  const shown = logs.filter((l) => level === "all" || l.level !== "info");
  return (
    <div>
      <div className="map-toolbar">
        <label className="inline-check">
          <input type="checkbox" checked={level === "warn"} onChange={(e) => setLevel(e.target.checked ? "warn" : "all")} /> Warnings and errors only
        </label>
      </div>
      {shown.length === 0 ? (
        <StateEmpty>Nothing logged.</StateEmpty>
      ) : (
        <ol className="log-list" role="log" aria-label="Run log">
          {shown.map((l) => (
            <li key={l.seq} className={`log-${l.level}`}>
              <span className="mono-dim">{new Date(l.ts).toLocaleTimeString()}</span> <span className="badge">{l.actionId ?? "run"}</span> {l.message}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

// ---------- Exports ----------

export function ExportsTab({ runId, ready }: { runId: string; ready: boolean }) {
  const [mermaid, setMermaid] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!ready) return;
    fetch(`/api/runs/${runId}/graph?format=mermaid`)
      .then((r) => (r.ok ? r.text() : null))
      .then(setMermaid);
  }, [runId, ready]);
  if (!ready) return <StateEmpty>Exports are available once the map is complete.</StateEmpty>;
  const base = `/api/runs/${runId}`;
  const files = [
    { href: `${base}/graph?format=json&download=1`, label: "Site graph (JSON)", note: "pages, links, forms, fields, buttons" },
    { href: `${base}/graph?format=mermaid&download=1`, label: "Mermaid (.mmd)", note: "paste into mermaid.live or a Markdown file" },
    { href: `${base}/graph?format=dot&download=1`, label: "Graphviz (.dot)", note: "render with: dot -Tsvg map.dot -o map.svg" },
    { href: fileUrl(runId, "sitemap.json"), label: "Crawl data (sitemap.json)", note: "every page, plus URLs not crawled and why" },
  ];
  return (
    <div>
      <ul className="export-list">
        {files.map((f) => (
          <li key={f.label}>
            <a href={f.href}>{f.label}</a> <span className="mono-dim">— {f.note}</span>
          </li>
        ))}
      </ul>
      {mermaid && (
        <>
          <div className="map-toolbar">
            <h3 className="sub-head">Mermaid preview</h3>
            <button
              className="secondary"
              onClick={() => {
                navigator.clipboard.writeText(mermaid).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                });
              }}
            >
              {copied ? "Copied" : "Copy"}
            </button>
            <span role="status" className="visually-hidden">
              {copied ? "Mermaid source copied to the clipboard" : ""}
            </span>
          </div>
          <pre className="code-block" tabIndex={0} role="region" aria-label="Mermaid source">
            {mermaid}
          </pre>
        </>
      )}
    </div>
  );
}

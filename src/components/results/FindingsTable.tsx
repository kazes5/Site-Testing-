"use client";

import { Fragment, useId, useMemo, useState } from "react";
import type { Finding, Severity } from "@/lib/actions/types";
import { RULES, ruleInfo } from "@/lib/report/rules";
import { SeverityBadge, SeverityBar, StateEmpty, StateError, StateLoading, TableScroll, useFileUrl, NewTab } from "./common";
import { SEVERITY_LABEL, SEVERITY_ORDER, countBySeverity, pageLabel, plural, severityRank } from "./types";

interface Props {
  runId: string;
  /** null while loading. */
  findings: Finding[] | null;
  error?: string | null;
  /** Action id → label, for the action filter and column. */
  actionLabels?: Record<string, string>;
  /** Page id → URL, to show paths for findings that only carry a page id. */
  pageUrls?: Record<string, string>;
  /** Hide the action filter/column (e.g. on a single action's tab). */
  singleAction?: boolean;
  emptyText?: string;
  /** Accessible name of the table region (must be unique on the page). */
  tableLabel?: string;
}

interface Group {
  key: string;
  actionId: string;
  ruleId: string;
  severity: Severity;
  title: string;
  items: Finding[];
  occurrences: number;
  pages: number;
}

const MAX_ITEMS = 25;

/**
 * A group's title: the rule catalog's short title when the rule is catalogued (so the dashboard
 * and the report name issues the same way); otherwise the findings' shared title, or a name
 * derived from the rule id by ruleInfo().
 */
function groupTitle(ruleId: string, items: Finding[]): string {
  if (RULES[ruleId]) return ruleInfo(ruleId).title;
  const titles = new Set(items.map((f) => f.title));
  return titles.size === 1 ? items[0].title : ruleInfo(ruleId).title;
}

function pageKey(f: Finding): string {
  return f.pageId ?? f.url ?? "";
}

function groupFindings(list: Finding[]): Group[] {
  const map = new Map<string, Finding[]>();
  for (const f of list) {
    const key = `${f.actionId}|${f.ruleId}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(f);
  }
  const groups: Group[] = [];
  map.forEach((items, key) => {
    const sorted = [...items].sort((a, b) => severityRank(a.severity) - severityRank(b.severity));
    groups.push({
      key,
      actionId: items[0].actionId,
      ruleId: items[0].ruleId,
      severity: sorted[0].severity,
      title: groupTitle(items[0].ruleId, items),
      items: sorted,
      occurrences: items.reduce((a, f) => a + (f.occurrences ?? 1), 0),
      pages: new Set(items.map(pageKey).filter(Boolean)).size,
    });
  });
  return groups.sort(
    (a, b) => severityRank(a.severity) - severityRank(b.severity) || b.occurrences - a.occurrences || a.ruleId.localeCompare(b.ruleId)
  );
}

function matches(f: Finding, q: string): boolean {
  if (!q) return true;
  const hay = [f.title, f.description, f.recommendation, f.ruleId, f.url, f.locator, f.pageId, f.evidence?.snippet].filter(Boolean).join(" ").toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

function Evidence({ runId, f }: { runId: string; f: Finding }) {
  const file = useFileUrl(runId);
  const e = f.evidence;
  if (!e) return null;
  const request = e.request !== undefined ? JSON.stringify(e.request, null, 2) : null;
  return (
    <div className="rx-evidence">
      {e.value !== undefined && (
        <div>
          <span className="mono-dim">Value:</span> <code className="mono">{String(e.value)}</code>
        </div>
      )}
      {e.snippet && <pre className="finding-evidence">{e.snippet}</pre>}
      {request && (
        <details className="rx-inline-details">
          <summary>Request</summary>
          <pre className="finding-evidence">{request}</pre>
        </details>
      )}
      {e.screenshot && (
        <figure className="finding-evidence">
          <a href={file(e.screenshot)} target="_blank" rel="noreferrer">
            <img src={file(e.screenshot)} alt={`Screenshot: ${f.title}${f.url ? ` on ${f.url}` : ""}`} loading="lazy" />
            <NewTab />
          </a>
          <figcaption>Screenshot · {e.screenshot}</figcaption>
        </figure>
      )}
    </div>
  );
}

function Detail({ runId, group, pageUrls, id }: { runId: string; group: Group; pageUrls?: Record<string, string>; id: string }) {
  const [showAll, setShowAll] = useState(false);
  const first = group.items[0];
  const sameText = group.items.every((f) => f.description === first.description && f.recommendation === first.recommendation);
  const items = showAll ? group.items : group.items.slice(0, MAX_ITEMS);
  return (
    <div className="finding-detail" id={id}>
      {sameText && <p className="rx-desc">{first.description}</p>}
      {sameText && (
        <p className="rx-reco recommendation">
          <strong>Recommendation:</strong> {first.recommendation}
        </p>
      )}
      {first.helpUrl && (
        <p>
          <a href={first.helpUrl} target="_blank" rel="noreferrer">
            Learn more about this rule
            <NewTab />
          </a>
        </p>
      )}
      <p className="rx-detail-head detail-label">Affected ({group.items.length})</p>
      <ul className="rx-affected">
        {items.map((f) => (
          <li key={f.id}>
            <div className="rx-affected-head">
              {group.items.length > 1 && f.severity !== group.severity && <SeverityBadge severity={f.severity} />}
              {f.url ? (
                <a href={f.url} target="_blank" rel="noreferrer" className="mono break">
                  {f.url}
                  <NewTab />
                </a>
              ) : (
                <span className="mono">{pageLabel(f.pageId, undefined, pageUrls)}</span>
              )}
              {f.pageId && f.url && pageUrls?.[f.pageId] && pageUrls[f.pageId] !== f.url && (
                <span className="mono-dim">on {pageLabel(f.pageId, undefined, pageUrls)}</span>
              )}
              {(f.occurrences ?? 1) > 1 && <span className="badge">×{f.occurrences}</span>}
              {f.browser && <span className="badge">{f.browser}</span>}
              {f.device && <span className="badge">{f.device}</span>}
            </div>
            {f.title !== group.title && <div className="rx-affected-title">{f.title}</div>}
            {f.locator && (
              <div>
                <span className="mono-dim">Locator:</span> <code className="mono break">{f.locator}</code>
              </div>
            )}
            {!sameText && (
              <>
                <p className="rx-desc">{f.description}</p>
                <p className="rx-reco recommendation">
                  <strong>Recommendation:</strong> {f.recommendation}
                </p>
              </>
            )}
            <Evidence runId={runId} f={f} />
          </li>
        ))}
      </ul>
      {group.items.length > MAX_ITEMS && (
        <button type="button" className="link-button" onClick={() => setShowAll(!showAll)}>
          {showAll ? "Show fewer" : `Show all ${group.items.length}`}
        </button>
      )}
    </div>
  );
}

/**
 * Generic findings table for any action: filter by severity, action, page and rule, free-text
 * search, grouped by rule with an expandable detail per group.
 */
export function FindingsTable({ runId, findings, error, actionLabels = {}, pageUrls, singleAction, emptyText, tableLabel = "Findings table" }: Props) {
  const uid = useId();
  const [q, setQ] = useState("");
  const [sevs, setSevs] = useState<Set<Severity>>(new Set(SEVERITY_ORDER));
  const [action, setAction] = useState("");
  const [page, setPage] = useState("");
  const [rule, setRule] = useState("");
  const [grouped, setGrouped] = useState(true);
  const [open, setOpen] = useState<Set<string>>(new Set());

  const all = useMemo(() => findings ?? [], [findings]);
  const actionIds = useMemo(() => Array.from(new Set(all.map((f) => f.actionId))), [all]);
  const pageOptions = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of all) {
      const k = pageKey(f);
      if (k && !m.has(k)) m.set(k, pageLabel(f.pageId, f.pageId && pageUrls?.[f.pageId] ? undefined : f.url, pageUrls));
    }
    return Array.from(m).sort((a, b) => a[1].localeCompare(b[1]));
  }, [all, pageUrls]);
  const ruleIds = useMemo(
    () => Array.from(new Set(all.filter((f) => !action || f.actionId === action).map((f) => f.ruleId))).sort(),
    [all, action]
  );

  // Everything except the severity filter, so the severity chips can show counts.
  const base = useMemo(
    () =>
      all.filter(
        (f) => (!action || f.actionId === action) && (!page || pageKey(f) === page) && (!rule || f.ruleId === rule) && matches(f, q)
      ),
    [all, action, page, rule, q]
  );
  const shown = useMemo(() => base.filter((f) => sevs.has(f.severity)), [base, sevs]);
  const baseCounts = countBySeverity(base);
  const shownCounts = countBySeverity(shown);
  const groups = useMemo(
    () =>
      grouped
        ? groupFindings(shown)
        : [...shown]
            .sort((a, b) => severityRank(a.severity) - severityRank(b.severity) || a.ruleId.localeCompare(b.ruleId))
            .map<Group>((f) => ({
              key: f.id,
              actionId: f.actionId,
              ruleId: f.ruleId,
              severity: f.severity,
              title: f.title,
              items: [f],
              occurrences: f.occurrences ?? 1,
              pages: pageKey(f) ? 1 : 0,
            })),
    [shown, grouped]
  );

  if (error) return <StateError>{error}</StateError>;
  if (findings === null) return <StateLoading>Loading findings…</StateLoading>;
  if (all.length === 0)
    return (
      <StateEmpty>
        <h3>No findings</h3>
        <p>{emptyText ?? "Nothing to fix here."}</p>
      </StateEmpty>
    );

  const filtered = q || action || page || rule || sevs.size !== SEVERITY_ORDER.length;
  const clear = () => {
    setQ("");
    setAction("");
    setPage("");
    setRule("");
    setSevs(new Set(SEVERITY_ORDER));
  };
  const toggleSev = (s: Severity) => {
    const next = new Set(sevs);
    if (next.has(s)) next.delete(s);
    else next.add(s);
    setSevs(next);
  };
  const toggleOpen = (key: string) => {
    const next = new Set(open);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setOpen(next);
  };
  const label = (id: string) => actionLabels[id] ?? id;
  const cols = singleAction ? 5 : 6;

  return (
    <div className="findings">
      <div className="findings-toolbar">
        <input
          type="search"
          className="filter-input"
          placeholder="Search findings"
          aria-label="Search findings"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {!singleAction && actionIds.length > 1 && (
          <label className="rx-select">
            <span>Action</span>
            <select value={action} onChange={(e) => (setAction(e.target.value), setRule(""))}>
              <option value="">All actions</option>
              {actionIds.map((id) => (
                <option key={id} value={id}>
                  {label(id)}
                </option>
              ))}
            </select>
          </label>
        )}
        {pageOptions.length > 1 && (
          <label className="rx-select">
            <span>Page</span>
            <select value={page} onChange={(e) => setPage(e.target.value)}>
              <option value="">All pages</option>
              {pageOptions.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        )}
        {ruleIds.length > 1 && (
          <label className="rx-select">
            <span>Rule</span>
            <select value={rule} onChange={(e) => setRule(e.target.value)}>
              <option value="">All rules</option>
              {ruleIds.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="inline-check">
          <input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} /> Group by rule
        </label>
        {filtered && (
          <button type="button" className="link-button" onClick={clear}>
            Clear filters
          </button>
        )}
      </div>

      <div className="rx-sev-filter" role="group" aria-label="Filter by severity">
        {SEVERITY_ORDER.map((s) => (
          <button
            key={s}
            type="button"
            className={`chip rx-sev-chip sev-chip-${s}`}
            aria-pressed={sevs.has(s)}
            onClick={() => toggleSev(s)}
            disabled={baseCounts[s] === 0 && !sevs.has(s)}
          >
            <span className={`sev sev-${s}`}>{SEVERITY_LABEL[s]}</span> <span className="mono">{baseCounts[s]}</span>
          </button>
        ))}
      </div>
      <SeverityBar counts={shownCounts} />
      <p className="mono-dim rx-count count" aria-live="polite">
        {plural(shown.length, "finding")}
        {grouped ? ` in ${plural(groups.length, "rule")}` : ""}
        {filtered ? ` (of ${all.length})` : ""}
      </p>

      {shown.length === 0 ? (
        <StateEmpty>
          No findings match these filters.{" "}
          <button type="button" className="link-button" onClick={clear}>
            Clear filters
          </button>
        </StateEmpty>
      ) : (
        <TableScroll label={tableLabel}>
          <table className="findings-table">
            <thead>
              <tr>
                <th scope="col">Severity</th>
                <th scope="col">Issue</th>
                <th scope="col" className="rx-hide-narrow">
                  Rule
                </th>
                {!singleAction && (
                  <th scope="col" className="rx-hide-narrow">
                    Action
                  </th>
                )}
                <th scope="col">{grouped ? "Pages" : "Page"}</th>
                <th scope="col" className="rx-num rx-hide-narrow">
                  Count
                </th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => {
                const isOpen = open.has(g.key);
                const detailId = `${uid}-${g.key.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
                const single = g.items.length === 1 ? g.items[0] : null;
                return (
                  <Fragment key={g.key}>
                    <tr className={`finding-row${isOpen ? " open" : ""}`} onClick={() => toggleOpen(g.key)}>
                      <td>
                        <SeverityBadge severity={g.severity} />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="rx-row-toggle"
                          aria-expanded={isOpen}
                          aria-controls={isOpen ? detailId : undefined}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleOpen(g.key);
                          }}
                        >
                          {g.title}
                        </button>
                      </td>
                      <td className="mono-dim rx-hide-narrow">{g.ruleId}</td>
                      {!singleAction && <td className="rx-hide-narrow">{label(g.actionId)}</td>}
                      <td className="mono-dim">
                        {single ? pageLabel(single.pageId, single.pageId && pageUrls?.[single.pageId] ? undefined : single.url, pageUrls) || "—" : g.pages ? plural(g.pages, "page") : "—"}
                      </td>
                      <td className="mono rx-num rx-hide-narrow">{g.occurrences}</td>
                    </tr>
                    {isOpen && (
                      <tr className="rx-detail-row">
                        <td colSpan={cols}>
                          <Detail runId={runId} group={g} pageUrls={pageUrls} id={detailId} />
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
    </div>
  );
}

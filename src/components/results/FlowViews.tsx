"use client";

// Phase 4 result views: flows (states, edges, skipped actions), flow tests, negative paths and
// fuzz. Simple tables; the findings and test drill-downs come from FindingsTable / TestsView.
import type { FlowEdge, FlowsData, FlowTestsData, FuzzData, NegativePathsData, SavedFlow } from "@/lib/actions/results";
import type { HostLabel } from "@/lib/runs/types";
import { Stat, StateEmpty, StateError, TableScroll, TestStatus } from "./common";
import { ModeBanner } from "./FormValidationView";
import { TestsView } from "./TestsView";
import { pathOf, plural } from "./types";

const EDGE_STATUS: Record<FlowEdge["status"], string> = {
  explored: "explored",
  "skipped-dangerous": "skipped: dangerous",
  "skipped-limit": "skipped: limit",
  failed: "failed",
};

function EdgeStatus({ status }: { status: FlowEdge["status"] }) {
  const cls = status === "explored" ? "passed" : status === "failed" || status === "skipped-dangerous" ? "failed" : "skipped";
  return <span className={`test-status ${cls} rx-edge-status`}>{EDGE_STATUS[status] ?? status}</span>;
}

function Network({ calls }: { calls: FlowEdge["network"] }) {
  if (calls.length === 0) return <span className="mono-dim">none</span>;
  return (
    <ul className="rx-net-list">
      {calls.map((c, i) => (
        <li key={i} className="mono break">
          <span className="badge method">{c.method}</span> {pathOf(c.url)} <span className={c.blocked ? "rx-blocked" : "mono-dim"}>{c.blocked ? "blocked" : c.status ?? "no response"}</span>
        </li>
      ))}
    </ul>
  );
}

function identityText(identity: FlowsData["identity"]): string {
  return identity === "anonymous" ? "anonymous (not logged in)" : `logged in with “${identity.profile}”`;
}

export function FlowsView({ data, hostLabel }: { data: FlowsData; hostLabel?: HostLabel }) {
  const title = new Map(data.states.map((s) => [s.id, s.title || pathOf(s.url)]));
  const explored = data.edges.filter((e) => e.status === "explored");
  const skipped = data.edges.filter((e) => e.status !== "explored");
  const leak = data.mode === "read-only" && data.stats.mutatingRequestsSent > 0;
  return (
    <div className="rx-view">
      <ModeBanner mode={data.mode} hostLabel={hostLabel} />
      {leak && <StateError>{plural(data.stats.mutatingRequestsSent, "mutating request")} reached the server in read-only mode. This should never happen; please report it.</StateError>}
      <p className="empty-hint">Explored as {identityText(data.identity)}. The Map tab draws these states and actions on the site graph.</p>
      <div className="stat-row">
        <Stat label="States" value={data.stats.states} />
        <Stat label="Actions explored" value={data.stats.explored} tone="good" />
        <Stat label="Skipped (dangerous)" value={data.stats.skippedDangerous} tone={data.stats.skippedDangerous ? "warn" : undefined} />
        <Stat label="Skipped (limits)" value={data.stats.skippedLimit} />
        <Stat label="Failed" value={data.stats.failed} tone={data.stats.failed ? "bad" : undefined} />
        <Stat label="Requests blocked" value={data.stats.blockedRequests} />
      </div>

      <h3 className="sub-head">States ({data.states.length})</h3>
      {data.states.length === 0 ? (
        <StateEmpty>No UI states were found.</StateEmpty>
      ) : (
        <TableScroll label="Flow states">
          <table className="plan-table">
            <thead>
              <tr>
                <th scope="col">State</th>
                <th scope="col">Kind</th>
                <th scope="col">URL</th>
                <th scope="col" className="rx-num">Actions out</th>
              </tr>
            </thead>
            <tbody>
              {data.states.map((s) => (
                <tr key={s.id}>
                  <th scope="row">{s.title || <span className="mono-dim">(no title)</span>}</th>
                  <td>
                    <span className={`badge rx-kind-${s.kind}`}>{s.kind}</span>
                  </td>
                  <td className="mono break">{pathOf(s.url)}</td>
                  <td className="mono rx-num">{data.edges.filter((e) => e.from === s.id).length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}

      <h3 className="sub-head">Actions explored ({explored.length})</h3>
      {explored.length === 0 ? (
        <StateEmpty>No action was carried out.</StateEmpty>
      ) : (
        <TableScroll label="Actions explored">
          <table className="plan-table">
            <thead>
              <tr>
                <th scope="col">Action</th>
                <th scope="col">From</th>
                <th scope="col">To</th>
                <th scope="col">What happened</th>
                <th scope="col">Network calls</th>
              </tr>
            </thead>
            <tbody>
              {explored.map((e) => (
                <tr key={e.id}>
                  <th scope="row">
                    <span className="badge">{e.kind}</span> {e.label ?? <span className="mono-dim">{e.locator}</span>}
                  </th>
                  <td>{title.get(e.from) ?? e.from}</td>
                  <td>{e.to ? (e.to === e.from ? <span className="mono-dim">same state</span> : title.get(e.to) ?? e.to) : "—"}</td>
                  <td>
                    {[e.urlChanged && "URL changed", e.modalOpened && "dialog opened", e.domChanged && !e.modalOpened && "content changed"].filter(Boolean).join(", ") || "no visible change"}
                    {e.note && <div className="rx-case-note">{e.note}</div>}
                  </td>
                  <td>
                    <Network calls={e.network} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}

      <h3 className="sub-head">Not carried out ({skipped.length})</h3>
      {skipped.length === 0 ? (
        <StateEmpty>Every candidate action was explored.</StateEmpty>
      ) : (
        <TableScroll label="Actions not carried out">
          <table className="plan-table">
            <thead>
              <tr>
                <th scope="col">Action</th>
                <th scope="col">On</th>
                <th scope="col">Status</th>
                <th scope="col">Why</th>
              </tr>
            </thead>
            <tbody>
              {skipped.map((e) => (
                <tr key={e.id}>
                  <th scope="row">
                    <span className="badge">{e.kind}</span> {e.label ?? e.locator}
                  </th>
                  <td>{title.get(e.from) ?? e.from}</td>
                  <td>
                    <EdgeStatus status={e.status} />
                  </td>
                  <td>
                    {e.note ??
                      (e.status === "skipped-dangerous"
                        ? "The label matches the dangerous-action list; it is never clicked."
                        : e.status === "skipped-limit"
                          ? "A state, depth or time limit was reached."
                          : "The click did not complete.")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </div>
  );
}

function FlowsTable({ flows }: { flows: SavedFlow[] }) {
  return (
    <TableScroll label="Flows">
      <table className="plan-table">
        <thead>
          <tr>
            <th scope="col">Flow</th>
            <th scope="col">Source</th>
            <th scope="col">Starts at</th>
            <th scope="col" className="rx-num">Steps</th>
          </tr>
        </thead>
        <tbody>
          {flows.map((f) => (
            <tr key={f.id}>
              <th scope="row">{f.name}</th>
              <td>
                <span className="badge">{f.source === "saved" ? "saved from map" : "auto"}</span>
              </td>
              <td className="mono break">{pathOf(f.startUrl)}</td>
              <td className="mono rx-num">{f.steps.length}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

export function FlowTestsView({ runId, data, label = "Flow tests" }: { runId: string; data: FlowTestsData; label?: string }) {
  return (
    <div className="rx-view">
      <h3 className="sub-head">Flows ({data.flows.length})</h3>
      {data.flows.length === 0 ? (
        <StateEmpty>No flows to replay. Run “Capture flows” or save a path from the Map tab.</StateEmpty>
      ) : (
        <FlowsTable flows={data.flows} />
      )}
      <h3 className="sub-head">Results</h3>
      <TestsView runId={runId} sources={data.records.length ? [{ actionId: "flow-tests", label, records: data.records }] : []} emptyText="No flow was replayed." />
    </div>
  );
}

const SCENARIO_LABEL: Record<NegativePathsData["scenarios"][number]["kind"], string> = {
  "double-submit": "Double click / submit",
  back: "Back button",
  reload: "Reload",
  "expired-session": "Expired session",
};

export function NegativePathsView({ data, flowNames = {} }: { data: NegativePathsData; flowNames?: Record<string, string> }) {
  const failed = data.scenarios.filter((s) => !s.passed).length;
  return (
    <div className="rx-view">
      <div className="stat-row">
        <Stat label="Scenarios" value={data.scenarios.length} />
        <Stat label="Passed" value={data.scenarios.length - failed} tone="good" />
        <Stat label="Failed" value={failed} tone={failed ? "bad" : "good"} />
      </div>
      {data.scenarios.length === 0 ? (
        <StateEmpty>No scenarios ran: there were no flows to disturb.</StateEmpty>
      ) : (
        <TableScroll label="Negative path scenarios">
          <table className="plan-table">
            <thead>
              <tr>
                <th scope="col">Scenario</th>
                <th scope="col">Flow</th>
                <th scope="col">Result</th>
                <th scope="col">Note</th>
              </tr>
            </thead>
            <tbody>
              {data.scenarios.map((s) => (
                <tr key={s.id}>
                  <th scope="row">{SCENARIO_LABEL[s.kind] ?? s.kind}</th>
                  <td>{flowNames[s.flowId] ?? <span className="mono">{s.flowId}</span>}</td>
                  <td>
                    <TestStatus status={s.passed ? "passed" : "failed"} />
                  </td>
                  <td>{s.note ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </div>
  );
}

export function FuzzView({ data, hostLabel }: { data: FuzzData; hostLabel?: HostLabel }) {
  const problems = data.fields.reduce((a, f) => a + f.problems, 0);
  return (
    <div className="rx-view">
      <ModeBanner mode={data.mode} hostLabel={hostLabel} />
      <p className="empty-hint">GET forms are submitted with each payload; POST forms only in full mode (otherwise only the page’s own behaviour is checked).</p>
      <div className="stat-row">
        <Stat label="Fields fuzzed" value={data.fields.length} />
        <Stat label="Payloads typed" value={data.fields.reduce((a, f) => a + f.payloads, 0)} />
        <Stat label="Problems" value={problems} tone={problems ? "bad" : "good"} />
      </div>
      {data.fields.length === 0 ? (
        <StateEmpty>No text fields were found on the mapped pages.</StateEmpty>
      ) : (
        <TableScroll label="Fuzzed fields">
          <table className="plan-table">
            <thead>
              <tr>
                <th scope="col">Field</th>
                <th scope="col">Page</th>
                <th scope="col">Form</th>
                <th scope="col" className="rx-num">Payloads</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {data.fields.map((f) => (
                <tr key={`${f.pageId}-${f.formId}-${f.field}`}>
                  <th scope="row">{f.field}</th>
                  <td className="mono break">{pathOf(f.url)}</td>
                  <td className="mono">{f.formId ? `#${f.formId}` : <span className="mono-dim">no form</span>}</td>
                  <td className="mono rx-num">{f.payloads}</td>
                  <td>{f.problems ? <span className="test-status failed">{plural(f.problems, "problem")}</span> : <span className="test-status passed">no problems</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </div>
  );
}

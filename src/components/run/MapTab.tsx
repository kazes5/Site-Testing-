"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { GraphEdge, GraphNode, SiteGraph } from "@/lib/map/graph";
import type { Step } from "@/lib/steps/types";
import { stepTitle } from "@/lib/suite/runtime/stepRuntime";
import { NewTab, StateEmpty } from "@/components/results/common";
import { DANGEROUS_EXPLANATION, EDGE_STATUS_TEXT, defaultFlowName, isFlowEdge, isUnresolved, shortestPath, stepsForPath } from "./flowPath";

const GraphView = dynamic(() => import("./GraphView"), { ssr: false, loading: () => <div className="graph-canvas" /> });

const fileUrl = (runId: string, rel: string) => `/api/runs/${runId}/files/${rel.split("/").map(encodeURIComponent).join("/")}`;
const nodeName = (n: GraphNode | undefined) => (n ? n.title || n.path : "(unknown)");
const KIND_TEXT: Record<GraphNode["kind"], string> = { page: "page", modal: "dialog (modal)", state: "UI state" };

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function edgeName(e: GraphEdge): string {
  return e.action?.label || e.action?.locator || e.kind;
}

// ---------- details ----------

function Interactions({ edges, byId, onOpen }: { edges: GraphEdge[]; byId: Map<string, GraphNode>; onOpen(id: string): void }) {
  if (edges.length === 0) return null;
  const ids = new Set(byId.keys());
  return (
    <>
      <h4 className="rx-detail-head">Interactions ({edges.length})</h4>
      <ul className="rx-interactions">
        {edges.map((e) => (
          <li key={e.id}>
            <button type="button" className="link-button" onClick={() => onOpen(e.id)}>
              {e.kind === "submit" ? "Submit" : "Click"} “{edgeName(e)}”
            </button>{" "}
            <span className="mono-dim">
              {e.status && e.status !== "explored"
                ? `· ${EDGE_STATUS_TEXT[e.status]}`
                : isUnresolved(e, ids)
                  ? ""
                  : e.to === e.from
                    ? "· no visible change"
                    : `→ ${nodeName(byId.get(e.to))}`}
            </span>
            {e.status === "skipped-dangerous" && <p className="rx-danger-note">{DANGEROUS_EXPLANATION}</p>}
          </li>
        ))}
      </ul>
    </>
  );
}

function NodeDetails({ runId, node, graph, onOpenEdge }: { runId: string; node: GraphNode; graph: SiteGraph; onOpenEdge(id: string): void }) {
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const from = node.discoveredFrom ? byId.get(node.discoveredFrom) : null;
  const fields = node.forms.reduce((a, f) => a + f.fields.length, 0) + node.looseFields.length;
  const out = graph.edges.filter((e) => e.from === node.id);
  const flowOut = out.filter(isFlowEdge);
  const reachedBy = graph.edges.filter((e) => isFlowEdge(e) && e.to === node.id && e.from !== node.id);
  return (
    <section className="node-details" aria-label="Page details" aria-live="polite">
      {node.screenshot && <img src={fileUrl(runId, node.screenshot)} alt={`Screenshot of ${node.title || node.path}`} />}
      <h3>{node.title || node.path}</h3>
      {node.kind !== "page" && <span className={`badge rx-kind-${node.kind}`}>{KIND_TEXT[node.kind]}</span>}
      <div>
        <a href={node.url} target="_blank" rel="noreferrer" className="mono-dim break">
          {node.url}
          <NewTab />
        </a>
      </div>
      <dl>
        {node.kind === "page" && (
          <>
            <dt>Status</dt>
            <dd className={node.status >= 400 || node.status === 0 ? "bad" : ""}>{node.status || "failed"}</dd>
          </>
        )}
        <dt>Depth</dt>
        <dd>{node.depth}</dd>
        <dt>Template</dt>
        <dd className="mono">{node.urlTemplate}</dd>
        <dt>Found via</dt>
        <dd>{node.foundVia.join(", ") || "—"}</dd>
        <dt>{node.kind === "page" ? "First linked from" : "Reached from"}</dt>
        <dd>{from ? nodeName(from) : "—"}</dd>
        {node.kind === "page" && (
          <>
            <dt>Forms / fields</dt>
            <dd>
              {node.forms.length} / {fields}
            </dd>
          </>
        )}
        <dt>Links out</dt>
        <dd>{out.filter((e) => e.kind === "link").length}</dd>
      </dl>
      {reachedBy.length > 0 && (
        <>
          <h4 className="rx-detail-head">Reached by</h4>
          <ul className="rx-interactions">
            {reachedBy.map((e) => (
              <li key={e.id}>
                <button type="button" className="link-button" onClick={() => onOpenEdge(e.id)}>
                  {e.kind === "submit" ? "Submit" : "Click"} “{edgeName(e)}”
                </button>{" "}
                <span className="mono-dim">on {nodeName(byId.get(e.from))}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <Interactions edges={flowOut} byId={byId} onOpen={onOpenEdge} />
    </section>
  );
}

function EdgeDetails({ edge, graph, onOpenNode }: { edge: GraphEdge; graph: SiteGraph; onOpenNode(id: string): void }) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const from = byId.get(edge.from);
  const unresolved = isUnresolved(edge, new Set(byId.keys()));
  const to = unresolved ? undefined : byId.get(edge.to);
  const network = edge.result?.network ?? [];
  const input = Object.entries(edge.action?.input ?? {});
  const effects = edge.result
    ? [edge.result.urlChanged && "URL changed", edge.result.modalOpened && "dialog opened", edge.result.domChanged && !edge.result.modalOpened && "content changed"].filter(Boolean)
    : [];
  return (
    <section className="node-details" aria-label="Interaction details" aria-live="polite">
      <div className="rx-edge-head">
        <span className="badge">{edge.kind}</span>
        {edge.status && (
          <span className={`test-status ${edge.status === "explored" ? "passed" : edge.status === "skipped-limit" ? "skipped" : "failed"} rx-edge-status`}>{EDGE_STATUS_TEXT[edge.status]}</span>
        )}
      </div>
      <h3>{edge.kind === "link" ? "Link" : `${edge.kind === "submit" ? "Submit" : "Click"} “${edgeName(edge)}”`}</h3>
      {edge.status === "skipped-dangerous" && <p className="rx-danger-note">{DANGEROUS_EXPLANATION}</p>}
      {edge.status === "skipped-limit" && <p className="empty-hint">Not clicked: a state, depth or time limit of the flows action was reached.</p>}
      {edge.status === "failed" && <p className="empty-hint">The action was tried but did not complete (element hidden, detached or timed out).</p>}
      <dl>
        <dt>On</dt>
        <dd>
          {from ? (
            <button type="button" className="link-button" onClick={() => onOpenNode(from.id)}>
              {nodeName(from)}
            </button>
          ) : (
            edge.from
          )}
        </dd>
        <dt>Leads to</dt>
        <dd>
          {to ? (
            to.id === edge.from ? (
              "the same state"
            ) : (
              <button type="button" className="link-button" onClick={() => onOpenNode(to.id)}>
                {nodeName(to)}
              </button>
            )
          ) : (
            "—"
          )}
        </dd>
        {edge.action && (
          <>
            <dt>Locator</dt>
            <dd className="mono break">{edge.action.locator}</dd>
          </>
        )}
        {edge.result && (
          <>
            <dt>Result</dt>
            <dd>{effects.join(", ") || "no visible change"}</dd>
          </>
        )}
      </dl>
      {input.length > 0 && (
        <>
          <h4 className="rx-detail-head">Typed</h4>
          <ul className="rx-net-list">
            {input.map(([k, v]) => (
              <li key={k} className="mono break">
                {k}: “{v}”
              </li>
            ))}
          </ul>
        </>
      )}
      {edge.kind !== "link" && (
        <>
          <h4 className="rx-detail-head">Network calls ({network.length})</h4>
          {network.length === 0 ? (
            <p className="empty-hint">No XHR or fetch requests.</p>
          ) : (
            <ul className="rx-net-list">
              {network.map((c, i) => (
                <li key={i} className="mono break">
                  <span className="badge method">{c.method}</span> {c.url}{" "}
                  <span className={c.blocked ? "rx-blocked" : "mono-dim"}>{c.blocked ? "blocked by the request guard" : c.status ?? "no response"}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

// ---------- save path as flow ----------

function SaveFlowDialog({ graph, initialTarget, open, onClose }: { graph: SiteGraph; initialTarget: string | null; open: boolean; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const nodes = useMemo(() => [...graph.nodes].sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path) || a.title.localeCompare(b.title)), [graph]);
  const seed = graph.nodes.find((n) => n.depth === 0)?.id ?? nodes[0]?.id ?? "";
  const [start, setStart] = useState(seed);
  const [target, setTarget] = useState("");
  const [name, setName] = useState("");
  const [nameEdited, setNameEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState<string | null>(null);

  // Opening resets the form: start at the seed, target the selected node (or a flow state).
  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      const fallback = graph.nodes.find((n) => n.kind !== "page")?.id ?? nodes.find((n) => n.id !== seed)?.id ?? "";
      setStart(seed);
      setTarget(initialTarget && initialTarget !== seed ? initialTarget : fallback);
      setNameEdited(false);
      setErrors([]);
      setSaved(null);
      dlg.showModal();
    } else if (!open && dlg.open) dlg.close();
  }, [open, initialTarget, seed, nodes, graph.nodes]);

  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const path = useMemo(() => (start && target ? shortestPath(graph, start, target) : null), [graph, start, target]);
  const steps: Step[] = useMemo(() => (path ? stepsForPath(graph, start, path) : []), [graph, start, path]);
  useEffect(() => {
    if (!nameEdited) setName(defaultFlowName(byId.get(start), byId.get(target)));
  }, [start, target, nameEdited, byId]);

  const startNode = byId.get(start);
  const problem = !target
    ? "Choose a target."
    : start === target
      ? "Choose a target different from the start."
      : startNode && startNode.kind !== "page"
        ? "Start from a page: dialogs and UI states can't be opened by URL."
        : !path
          ? `No path from “${nodeName(startNode)}” to “${nodeName(byId.get(target))}” using links and explored clicks.`
          : null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (problem || !startNode) return;
    if (!name.trim()) {
      setErrors(["Give the flow a name."]);
      return;
    }
    setBusy(true);
    setErrors([]);
    try {
      const res = await fetch("/api/flows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), host: hostOf(graph.seedUrl || startNode.url), startUrl: startNode.url, steps }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrors(Array.isArray(data?.errors) && data.errors.length ? data.errors : [data?.error ?? `Could not save (the server answered ${res.status})`]);
        return;
      }
      setSaved(name.trim());
    } catch (err) {
      setErrors([`Request failed: ${err instanceof Error ? err.message : String(err)}`]);
    } finally {
      setBusy(false);
    }
  }

  const option = (n: GraphNode) => (
    <option key={n.id} value={n.id}>
      {n.kind !== "page" ? `[${n.kind}] ` : ""}
      {n.path}
      {n.title ? ` — ${n.title}` : ""}
    </option>
  );

  return (
    <dialog ref={ref} className="rx-dialog" aria-labelledby="save-flow-title" onClose={onClose}>
      <form className="rx-dialog-body" onSubmit={save} noValidate>
        <h2 id="save-flow-title">Save path as flow</h2>
        <p className="empty-hint">
          The shortest path between two nodes, through links and explored clicks, is saved as a flow for {hostOf(graph.seedUrl) || "this host"}. “Flow tests”
          replays saved flows in later runs.
        </p>
        <label className="field">
          <span className="field-label">Start</span>
          <select value={start} onChange={(e) => setStart(e.target.value)}>
            {nodes.filter((n) => n.kind === "page").map(option)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Target</span>
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">(choose)</option>
            {nodes.filter((n) => n.id !== start).map(option)}
          </select>
        </label>
        <div>
          <h3 className="rx-detail-head" id="save-flow-steps">
            Steps{steps.length ? ` (${steps.length})` : ""}
          </h3>
          {problem ? (
            <p className="field-hint" role="status">
              {problem}
            </p>
          ) : (
            <ol className="rx-steps-preview" aria-labelledby="save-flow-steps">
              {steps.map((s, i) => (
                <li key={i}>{stepTitle(s)}</li>
              ))}
            </ol>
          )}
        </div>
        <label className="field">
          <span className="field-label">Name</span>
          <input
            type="text"
            value={name}
            maxLength={80}
            onChange={(e) => {
              setName(e.target.value);
              setNameEdited(true);
            }}
          />
        </label>
        {errors.length > 0 && (
          <div className="error-box" role="alert">
            <ul>
              {errors.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </div>
        )}
        <p role="status" className="field-hint">
          {saved ? <span className="rx-saved">✓ Saved “{saved}”. Flow tests will replay it on the next run for this host.</span> : null}
        </p>
        <div className="rx-dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>
            {saved ? "Close" : "Cancel"}
          </button>
          <button type="submit" className="primary" disabled={busy || !!problem}>
            {busy ? "Saving…" : "Save flow"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

// ---------- tab ----------

export function MapTab({ runId, graph }: { runId: string; graph: SiteGraph }) {
  const [showNav, setShowNav] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const node = graph.nodes.find((n) => n.id === selected) ?? null;
  const edge = graph.edges.find((e) => e.id === selectedEdge) ?? null;
  const navCount = graph.edges.filter((e) => e.global).length;
  const flowEdges = graph.edges.filter(isFlowEdge);
  const dangerous = flowEdges.filter((e) => e.status === "skipped-dangerous").length;
  const states = graph.nodes.filter((n) => n.kind !== "page").length;
  if (graph.nodes.length === 0) return <StateEmpty>The map appears here as pages are discovered.</StateEmpty>;

  const selectNode = (id: string | null) => {
    setSelected(id);
    setSelectedEdge(null);
  };
  const selectEdge = (id: string | null) => {
    setSelectedEdge(id);
    const e = graph.edges.find((x) => x.id === id);
    if (e) setSelected(e.from);
  };

  return (
    <div>
      <div className="map-toolbar">
        <span className="empty-hint">
          {graph.nodes.length - states} pages{states ? ` · ${states} dialogs and UI states` : ""}
          {flowEdges.length ? ` · ${flowEdges.length} interactions` : ""}
          {dangerous ? ` · ${dangerous} skipped as dangerous` : ""}
        </span>
        <label className="rx-select">
          <span>Show details for</span>
          <select value={selected ?? ""} onChange={(e) => selectNode(e.target.value || null)}>
            <option value="">(none)</option>
            {[...graph.nodes]
              .sort((a, b) => a.path.localeCompare(b.path) || a.depth - b.depth)
              .map((n) => (
                <option key={n.id} value={n.id}>
                  {n.kind !== "page" ? `[${n.kind}] ` : ""}
                  {n.path}
                  {n.title ? ` — ${n.title}` : ""}
                </option>
              ))}
          </select>
        </label>
        <label className="inline-check">
          <input type="checkbox" checked={showNav} onChange={(e) => setShowNav(e.target.checked)} /> Show navigation links ({navCount})
        </label>
        <button type="button" className="secondary" onClick={() => setSaveOpen(true)} disabled={graph.nodes.length < 2} aria-haspopup="dialog">
          Save path as flow
        </button>
      </div>
      <ul className="rx-map-legend" aria-label="Map legend">
        <li>
          <span className="rx-swatch" aria-hidden /> link (solid: how the crawler first found a page; dashed grey: other links)
        </li>
        {flowEdges.length > 0 && (
          <>
            <li>
              <span className="rx-swatch click" aria-hidden /> click
            </li>
            <li>
              <span className="rx-swatch submit" aria-hidden /> form submit
            </li>
            <li>
              <span className="rx-swatch danger" aria-hidden /> skipped as dangerous (⊘)
            </li>
          </>
        )}
        {states > 0 && (
          <>
            <li>
              <span className="rx-swatch shape modal" aria-hidden /> dialog (hexagon)
            </li>
            <li>
              <span className="rx-swatch shape state" aria-hidden /> UI state (ellipse)
            </li>
          </>
        )}
      </ul>
      <div className="map-layout">
        <GraphView graph={graph} showNavigation={showNav} selected={selected} onSelect={selectNode} selectedEdge={selectedEdge} onSelectEdge={selectEdge} />
        {edge ? (
          <EdgeDetails edge={edge} graph={graph} onOpenNode={selectNode} />
        ) : node ? (
          <NodeDetails runId={runId} node={node} graph={graph} onOpenEdge={selectEdge} />
        ) : (
          <section className="node-details empty-hint" aria-label="Page details" aria-live="polite">
            Click a page, dialog, state or interaction on the map, or choose one above, to see its details.
          </section>
        )}
      </div>
      <SaveFlowDialog graph={graph} initialTarget={selected} open={saveOpen} onClose={() => setSaveOpen(false)} />
    </div>
  );
}

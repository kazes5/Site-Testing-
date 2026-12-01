"use client";

import Link from "next/link";
import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Edition, ReportFormat, ReportModel } from "@/lib/report/types";
import { ReportDocument } from "@/lib/report/template/ReportDocument";
import "@/lib/report/template/report.css";
import { StateEmpty, StateError, StateLoading, runFileUrl } from "@/components/results";
import { useRunEvents } from "@/components/run/useRunEvents";
import { BrandingForm } from "./BrandingForm";
import { reportApiUrl, reportAvailability, reportDownloadUrl, reportPageUrl } from "./status";
import "./report-page.css";

const EDITIONS: { id: Edition; label: string; note: string }[] = [
  { id: "client", label: "Client", note: "plain language, with your branding" },
  { id: "technical", label: "Technical", note: "everything: rule ids, locators, evidence, per-page appendix" },
];

const DOWNLOADS: { group: string; edition: Edition; items: { format: ReportFormat; label: string }[] }[] = [
  {
    group: "Client edition",
    edition: "client",
    items: [
      { format: "html", label: "HTML" },
      { format: "pdf", label: "PDF" },
    ],
  },
  {
    group: "Technical edition",
    edition: "technical",
    items: [
      { format: "html", label: "HTML" },
      { format: "pdf", label: "PDF" },
    ],
  },
  {
    group: "Data",
    edition: "technical",
    items: [
      { format: "json", label: "JSON" },
      { format: "csv-findings", label: "Findings CSV" },
      { format: "csv-tests", label: "Tests CSV" },
    ],
  },
];

type Load =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready" }
  | { status: "not-finished"; message?: string }
  | { status: "not-found"; message?: string }
  | { status: "error"; message: string };

const errorText = async (res: Response) => {
  const body = await res.json().catch(() => null);
  return (body && typeof body.error === "string" && body.error) || `The server answered ${res.status}`;
};

/** Keeps a template error from taking the whole page (and its downloads) down. */
class DocumentBoundary extends Component<{ children: ReactNode; resetKey: string }, { error: string | null; key: string }> {
  state = { error: null as string | null, key: this.props.resetKey };
  static getDerivedStateFromError(err: unknown) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
  static getDerivedStateFromProps(props: { resetKey: string }, state: { error: string | null; key: string }) {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }
  render() {
    if (this.state.error)
      return (
        <StateError>
          <h3>Couldn&apos;t display the report</h3>
          <p>{this.state.error}. The downloads above may still work.</p>
        </StateError>
      );
    return this.props.children;
  }
}

function formatTime(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/**
 * The in-app report (/runs/<id>/report): edition switch (kept in the URL), the report
 * document, downloads for every format and edition, Regenerate and the branding form. Shows
 * clear states while the run is still going, while the report is being built, and when
 * building it failed (report_ready.error).
 */
export function ReportView({ runId, edition }: { runId: string; edition: Edition }) {
  const live = useRunEvents(runId);
  const run = live.run;
  const [mountedAt] = useState(() => Date.now());
  const [model, setModel] = useState<ReportModel | null>(null);
  const [load, setLoad] = useState<Load>({ status: "idle" });
  const [regen, setRegen] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [brandingOpen, setBrandingOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  // A failed report_ready we've since fixed by regenerating (its seq).
  const [fixedFailure, setFixedFailure] = useState<number | null>(null);
  const brandingButton = useRef<HTMLButtonElement>(null);

  const availability = run ? reportAvailability(run, live.report, live.reportWaitOver, mountedAt) : null;
  const failed = availability === "failed" && live.report?.seq !== fixedFailure;
  const shouldFetch = availability === "ready" || availability === "unknown" || (availability === "failed" && !failed);

  const fetchModel = useCallback(async () => {
    setLoad((l) => (l.status === "ready" ? l : { status: "loading" }));
    try {
      const res = await fetch(`${reportApiUrl(runId)}?format=json`);
      if (res.status === 409) return setLoad({ status: "not-finished", message: await errorText(res) });
      if (res.status === 404) return setLoad({ status: "not-found", message: await errorText(res) });
      if (!res.ok) return setLoad({ status: "error", message: await errorText(res) });
      setModel((await res.json()) as ReportModel);
      setLoad({ status: "ready" });
    } catch (err) {
      setLoad({ status: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }, [runId]);

  // Load when the report is ready, and again whenever a newer report_ready arrives.
  const reportKey = live.report?.generatedAt ?? "";
  useEffect(() => {
    if (shouldFetch) fetchModel();
  }, [shouldFetch, reportKey, fetchModel]);

  useEffect(() => {
    if (!live.report || new Date(live.report.ts).getTime() < mountedAt - 2000) return;
    setAnnouncement(live.report.error ? `The report could not be built: ${live.report.error}` : "The report is ready.");
  }, [live.report, mountedAt]);

  const prevEdition = useRef(edition);
  useEffect(() => {
    if (prevEdition.current !== edition) setAnnouncement(`Showing the ${edition} edition.`);
    prevEdition.current = edition;
  }, [edition]);

  const regenerate = async () => {
    setRegen({ busy: true, error: null });
    setAnnouncement("Regenerating the report…");
    try {
      const res = await fetch(reportApiUrl(runId), { method: "POST" });
      if (!res.ok) {
        const message = `Could not regenerate the report: ${await errorText(res)}`;
        setRegen({ busy: false, error: message });
        setAnnouncement("");
        return;
      }
      const body = (await res.json().catch(() => null)) as { generatedAt?: string } | null;
      if (live.report?.error) setFixedFailure(live.report.seq);
      await fetchModel();
      setRegen({ busy: false, error: null });
      setAnnouncement(`Report regenerated${body?.generatedAt ? ` at ${new Date(body.generatedAt).toLocaleTimeString()}` : ""}.`);
    } catch (err) {
      setRegen({ busy: false, error: `Could not regenerate the report: ${err instanceof Error ? err.message : String(err)}` });
      setAnnouncement("");
    }
  };

  const host = run?.safety.host ?? model?.run.host ?? "this run";
  const dashboard = `/runs/${encodeURIComponent(runId)}`;
  const showDocument = !!model && load.status === "ready" && !failed;

  // ---------- states before there is a report to show ----------
  let state: ReactNode = null;
  if (live.error) {
    state = (
      <StateError>
        <h2>Couldn&apos;t load this run</h2>
        <p>
          {live.error}. <Link href="/runs">Back to runs</Link>
        </p>
      </StateError>
    );
  } else if (!run) {
    state = <StateLoading>Loading run…</StateLoading>;
  } else if (availability === "running" || load.status === "not-finished") {
    const done = run.actions.filter((a) => ["succeeded", "failed", "skipped", "cancelled"].includes(a.status)).length;
    state = (
      <StateEmpty>
        <h2>The run hasn&apos;t finished yet</h2>
        <p>
          The report is built automatically when the run finishes. The run is {run.status.replace(/_/g, " ")}, with {done} of {run.actions.length} actions done
          {load.status === "not-finished" && load.message ? ` (${load.message})` : ""}. <Link href={dashboard}>Follow the run on its dashboard</Link>.
        </p>
      </StateEmpty>
    );
  } else if (availability === "building") {
    state = <StateLoading>The run finished; building the report…</StateLoading>;
  } else if (failed) {
    state = (
      <StateError>
        <h2>The report could not be built</h2>
        <p className="rp-error-detail">{live.report?.error}</p>
        <p>
          <button type="button" className="secondary" onClick={regenerate} disabled={regen.busy}>
            {regen.busy ? "Trying again…" : "Try again"}
          </button>
        </p>
      </StateError>
    );
  } else if (load.status === "not-found") {
    state = (
      <StateError>
        <h2>No report for this run</h2>
        <p>
          {load.message ?? "The server has no report for this run"}. <Link href={dashboard}>Back to the run</Link>
        </p>
      </StateError>
    );
  } else if (load.status === "error" && !model) {
    state = (
      <StateError>
        <h2>Couldn&apos;t load the report</h2>
        <p>
          {load.message}.{" "}
          <button type="button" className="link-button" onClick={fetchModel}>
            Retry
          </button>
        </p>
      </StateError>
    );
  } else if (!showDocument) {
    state = <StateLoading>Loading report…</StateLoading>;
  }

  return (
    <div className="app-shell wide rp-page">
      <div className="run-header rp-header">
        <div>
          <p className="rp-back">
            <Link href={dashboard}>
              <span aria-hidden>← </span>Run dashboard for {host}
            </Link>
          </p>
          {/* The report document carries the page's h1; this one stands in while there is none. */}
          {!showDocument && <h1 className="rp-title">Report for {host}</h1>}
          {showDocument && model && (
            <p className="mono-dim rp-meta">
              Report generated {formatTime(model.generatedAt)}
            </p>
          )}
        </div>
        {showDocument && (
          <div className="run-controls">
            <button
              ref={brandingButton}
              type="button"
              className="secondary"
              aria-expanded={brandingOpen}
              aria-controls="rp-branding-panel"
              onClick={() => setBrandingOpen((o) => !o)}
            >
              {brandingOpen ? "Hide branding" : "Edit branding"}
            </button>
            <button type="button" className="secondary" onClick={regenerate} disabled={regen.busy}>
              {regen.busy ? "Regenerating…" : "Regenerate"}
            </button>
          </div>
        )}
      </div>
      <p className="visually-hidden" role="status">
        {announcement}
      </p>
      {regen.error && (
        <div className="state-error" role="alert">
          <p>{regen.error}</p>
        </div>
      )}

      {state}

      {showDocument && model && (
        <>
          <section className="panel rp-toolbar" aria-label="Report options">
            <div className="rp-editions" role="group" aria-labelledby="rp-editions-label">
              <span className="rp-label" id="rp-editions-label">
                Edition
              </span>
              <div className="rp-edition-links">
                {EDITIONS.map((e) => (
                  <Link
                    key={e.id}
                    href={reportPageUrl(runId, e.id)}
                    replace
                    scroll={false}
                    className="chip rp-edition"
                    aria-current={edition === e.id ? "true" : undefined}
                  >
                    {e.label}
                  </Link>
                ))}
              </div>
              <span className="mono-dim rp-edition-note">{EDITIONS.find((e) => e.id === edition)?.note}</span>
            </div>
            <div className="rp-downloads" role="group" aria-labelledby="rp-downloads-label">
              <span className="rp-label" id="rp-downloads-label">
                Download
              </span>
              <ul className="rp-download-list">
                {DOWNLOADS.map((g) => (
                  <li key={g.group}>
                    <span className="rp-download-group">{g.group}</span>
                    {g.items.map((d) => (
                      <a key={d.format} className="button-link rp-download" href={reportDownloadUrl(runId, d.format, g.edition)} download>
                        {d.label}
                        <span className="visually-hidden">, {g.group.toLowerCase()}, download</span>
                      </a>
                    ))}
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {brandingOpen && (
            <section id="rp-branding-panel" className="panel rp-branding-panel" aria-label="Client branding">
              <BrandingForm
                url={`${reportApiUrl(runId)}/branding`}
                onSaved={fetchModel}
                onClose={() => {
                  setBrandingOpen(false);
                  brandingButton.current?.focus();
                }}
              />
            </section>
          )}

          <div className="rp-document">
            <DocumentBoundary resetKey={`${edition}|${model.generatedAt}`}>
              <ReportDocument model={model} edition={edition} assetUrl={(rel) => runFileUrl(runId, rel)} />
            </DocumentBoundary>
          </div>
        </>
      )}
    </div>
  );
}

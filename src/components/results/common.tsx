"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Severity } from "@/lib/actions/types";
import { SEVERITY_LABEL, SEVERITY_ORDER } from "./types";
import "./results.css";

// ---------- run files ----------

export type FileResolver = (runId: string, rel: string) => string;

/** /api/runs/<id>/files/<path relative to the run folder>, each segment encoded. */
export const runFileUrl: FileResolver = (runId, rel) =>
  `/api/runs/${encodeURIComponent(runId)}/files/${rel.split("/").map(encodeURIComponent).join("/")}`;

/** Lets the dev preview swap real file URLs for placeholders. */
export const FileUrlContext = createContext<FileResolver>(runFileUrl);

export function useFileUrl(runId: string): (rel: string) => string {
  const resolve = useContext(FileUrlContext);
  return (rel: string) => resolve(runId, rel);
}

/** Appended inside every target="_blank" link (WCAG 3.2.5 advisory; review R9). */
export function NewTab() {
  return <span className="visually-hidden"> (opens in a new tab)</span>;
}

// ---------- severity ----------

export function SeverityBadge({ severity }: { severity: Severity }) {
  return <span className={`sev sev-${severity}`}>{SEVERITY_LABEL[severity]}</span>;
}

/** A horizontal bar with one segment per severity, sized by count. */
export function SeverityBar({ counts, label = "Findings by severity" }: { counts: Record<Severity, number>; label?: string }) {
  const total = SEVERITY_ORDER.reduce((a, s) => a + (counts[s] ?? 0), 0);
  const text = SEVERITY_ORDER.filter((s) => counts[s]).map((s) => `${counts[s]} ${s}`).join(", ") || "none";
  return (
    <div className="sev-bar" role="img" aria-label={total === 0 ? "No findings" : `${label}: ${text}`}>
      {SEVERITY_ORDER.filter((s) => counts[s]).map((s) => (
        <span key={s} className={`sev-${s}`} style={{ flexGrow: counts[s] }} title={`${counts[s]} ${s}`} />
      ))}
    </div>
  );
}

/** "3 critical · 2 serious …" as small badges, for summaries. */
export function SeverityCounts({ counts }: { counts: Record<Severity, number> }) {
  const shown = SEVERITY_ORDER.filter((s) => counts[s]);
  if (shown.length === 0) return <span className="mono-dim">No findings</span>;
  return (
    <span className="rx-sev-counts">
      {shown.map((s) => (
        <span key={s} className={`sev sev-${s}`}>
          {counts[s]} {s}
        </span>
      ))}
    </span>
  );
}

// ---------- states ----------

export function StateEmpty({ children }: { children: ReactNode }) {
  return <div className="state-empty">{children}</div>;
}

export function StateLoading({ children = "Loading…" }: { children?: ReactNode }) {
  return (
    <div className="state-loading" role="status" aria-live="polite">
      {children}
    </div>
  );
}

export function StateError({ children }: { children: ReactNode }) {
  return (
    <div className="state-error" role="alert">
      {children}
    </div>
  );
}

// ---------- small pieces ----------

export function TestStatus({ status }: { status: "passed" | "failed" | "skipped" }) {
  return <span className={`test-status ${status}`}>{status}</span>;
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: "good" | "warn" | "bad" }) {
  return (
    <div className={`stat${tone ? ` rx-tone-${tone}` : ""}`}>
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

/**
 * Wraps wide tables so they scroll inside their box instead of widening the page. When the
 * table actually overflows, the wrapper becomes a named, focusable region so keyboard users
 * can scroll it (WCAG 2.1.1; axe "scrollable-region-focusable"); otherwise it stays out of
 * the tab order.
 */
export function TableScroll({ children, label }: { children: ReactNode; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrollable, setScrollable] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setScrollable(el.scrollWidth > el.clientWidth + 1);
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    return () => ro?.disconnect();
  }, []);
  const focusable = scrollable || !!label;
  return (
    <div
      ref={ref}
      className="table-scroll rx-table-scroll"
      role={focusable ? "region" : undefined}
      aria-label={focusable ? label ?? "Scrollable table" : undefined}
      tabIndex={focusable ? 0 : undefined}
    >
      {children}
    </div>
  );
}

/** A segmented single-choice filter (radio semantics via aria-pressed buttons). */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="rx-segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className="chip" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

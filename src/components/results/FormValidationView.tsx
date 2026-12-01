"use client";

import type { FormCase, FormCaseKind, FormCaseOutcome, FormValidationData } from "@/lib/actions/results";
import type { HostLabel } from "@/lib/runs/types";
import { Stat, StateEmpty, StateError, TableScroll } from "./common";
import { pathOf, plural } from "./types";

const KIND_LABEL: Record<FormCaseKind, string> = {
  "empty-submit": "Empty submit",
  "required-blank": "Required left blank",
  "bad-format": "Wrong format",
  "too-short": "Too short",
  "too-long": "Too long",
  "below-min": "Below minimum",
  "above-max": "Above maximum",
  "valid-submit": "Valid submit",
};

const OUTCOME_LABEL: Record<FormCaseOutcome, string> = {
  "error-shown": "Error shown",
  "no-error": "No error shown",
  "blocked-request": "Submitted (blocked)",
  navigated: "Navigated away",
  accepted: "Accepted",
  skipped: "Skipped",
};

function caseClass(c: FormCase): "pass" | "fail" | "skip" {
  if (c.outcome === "skipped") return "skip";
  return c.passed ? "pass" : "fail";
}

/** The mode banner: read-only on production unless form submissions were allowed. */
export function ModeBanner({ mode, hostLabel }: { mode: FormValidationData["mode"]; hostLabel?: HostLabel }) {
  if (mode === "read-only") {
    return (
      <div className="warning-box rx-mode-banner read-only" role="note">
        <strong>Read-only on {hostLabel ?? "production"}.</strong> Forms were filled but never submitted for real: the request guard aborted every
        request the browser tried to send, and valid submits were skipped. Label the host staging/demo in Settings, or allow form
        submissions for a run, to test full submits.
      </div>
    );
  }
  return (
    <div className="rx-mode-banner full" role="note">
      <strong>Full mode{hostLabel ? ` (${hostLabel})` : ""}.</strong> Forms could be submitted; dangerous actions were still skipped.
    </div>
  );
}

/** Per-form case matrix (cases × outcome), skipped forms with reasons, and request counts. */
export function FormValidationView({ data, hostLabel }: { data: FormValidationData; hostLabel?: HostLabel }) {
  const tested = data.forms.filter((f) => !f.skippedReason);
  const skipped = data.forms.filter((f) => f.skippedReason);
  const cases = tested.flatMap((f) => f.cases);
  const failed = cases.filter((c) => caseClass(c) === "fail").length;
  const passed = cases.filter((c) => caseClass(c) === "pass").length;
  const leak = data.mode === "read-only" && data.mutatingRequestsSent > 0;

  return (
    <div className="rx-view">
      <ModeBanner mode={data.mode} hostLabel={hostLabel} />
      {leak && (
        <StateError>
          {plural(data.mutatingRequestsSent, "mutating request")} reached the server in read-only mode. This should never happen; please report it.
        </StateError>
      )}
      <div className="stat-row">
        <Stat label="Forms tested" value={tested.length} />
        <Stat label="Cases passed" value={passed} tone="good" />
        <Stat label="Cases failed" value={failed} tone={failed ? "bad" : "good"} />
        <Stat label="Forms skipped" value={skipped.length} tone={skipped.length ? "warn" : undefined} />
        <Stat label="Mutating requests sent" value={data.mutatingRequestsSent} tone={leak ? "bad" : data.mutatingRequestsSent ? "warn" : "good"} />
        <Stat label="Requests blocked" value={data.blockedRequests} />
      </div>

      {data.forms.length === 0 && <StateEmpty>No forms were found on the mapped pages.</StateEmpty>}

      {tested.map((f) => {
        const fFailed = f.cases.filter((c) => caseClass(c) === "fail").length;
        return (
          <section key={`${f.pageId}-${f.formId}`} className="rx-form" aria-label={`Form ${f.formId} on ${pathOf(f.url)}`}>
            <div className="page-divider-row rx-form-head">
              <span className="mono">{pathOf(f.url)}</span> <span className="badge method">{f.method}</span> <span className="mono">#{f.formId}</span>
              <span className="mono-dim"> → {pathOf(f.action)}</span>
              <span className="rx-form-count">{fFailed ? <span className="test-status failed">{fFailed} failed</span> : <span className="test-status passed">all passed</span>}</span>
            </div>
            {f.cases.length === 0 ? (
              <StateEmpty>No cases were generated for this form.</StateEmpty>
            ) : (
              <TableScroll>
                <table className="case-matrix">
                  <thead>
                    <tr>
                      <th scope="col">Case</th>
                      <th scope="col">Field</th>
                      <th scope="col">Value</th>
                      <th scope="col" className="rx-hide-narrow">
                        Expected
                      </th>
                      <th scope="col">Outcome</th>
                    </tr>
                  </thead>
                  <tbody>
                    {f.cases.map((c) => {
                      const cls = caseClass(c);
                      return (
                        <tr key={c.id}>
                          <th scope="row">{KIND_LABEL[c.kind] ?? c.kind}</th>
                          <td>{c.field ?? <span className="mono-dim">form</span>}</td>
                          <td className="mono break">{c.value === undefined ? "" : c.value === "" ? <span className="mono-dim">(empty)</span> : c.value}</td>
                          <td className="rx-hide-narrow">{c.expected}</td>
                          <td className={`case ${cls}`}>
                            <span className="rx-case-outcome">
                              <span aria-hidden>{cls === "pass" ? "✓" : cls === "fail" ? "✗" : "–"}</span> {OUTCOME_LABEL[c.outcome] ?? c.outcome}
                              <span className="rx-sr">{cls === "pass" ? " (pass)" : cls === "fail" ? " (fail)" : ""}</span>
                            </span>
                            {c.note && <div className="rx-case-note">{c.note}</div>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableScroll>
            )}
          </section>
        );
      })}

      {skipped.length > 0 && (
        <>
          <h3 className="sub-head">Skipped forms ({skipped.length})</h3>
          <ul className="rx-skipped">
            {skipped.map((f) => (
              <li key={`${f.pageId}-${f.formId}`}>
                <span className="mono">{pathOf(f.url)}</span> <span className="mono">#{f.formId}</span> <span className="badge method">{f.method}</span>
                <div>{f.skippedReason}</div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

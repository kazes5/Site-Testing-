"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import type { ReviewData } from "@/lib/actions/results";
import type { ActionStatus } from "@/lib/runs/types";
import type { TestCase, TestPlan } from "@/lib/types";
import { StateEmpty, StateError, StateLoading, TableScroll } from "./common";
import { pathOf, plural } from "./types";

export type SubmitPlan = (plan: TestPlan) => Promise<{ ok: boolean; error?: string }>;

/** POST /api/runs/<id>/actions/review/input  { input: { plan } } */
export function postReview(runId: string): SubmitPlan {
  return async (plan) => {
    try {
      const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/actions/review/input`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: { plan } }),
      });
      if (res.ok) return { ok: true };
      const body = await res.json().catch(() => ({}));
      return { ok: false, error: body?.error ?? `The server answered ${res.status}` };
    } catch (err) {
      return { ok: false, error: `Request failed: ${err instanceof Error ? err.message : String(err)}` };
    }
  };
}

function allCases(plan: TestPlan): TestCase[] {
  return plan.pages.flatMap((p) => p.components.flatMap((c) => c.testCases));
}

function setIncluded(plan: TestPlan, pred: (tc: TestCase, pageId: string) => boolean, included: boolean | ((tc: TestCase) => boolean)): TestPlan {
  return {
    ...plan,
    pages: plan.pages.map((p) => ({
      ...p,
      components: p.components.map((c) => ({
        ...c,
        testCases: c.testCases.map((tc) =>
          pred(tc, p.pageId) ? { ...tc, included: typeof included === "function" ? included(tc) : included } : tc
        ),
      })),
    })),
  };
}

/** The v1 plan editor: per-case include checkbox, type/priority badges and expected result. */
export function PlanTable({
  plan,
  editable,
  onChange,
  onlyIncluded,
}: {
  plan: TestPlan;
  editable: boolean;
  onChange?: (plan: TestPlan) => void;
  onlyIncluded?: boolean;
}) {
  const cols = editable ? 5 : 4;
  return (
    <TableScroll label={editable ? "Test plan" : "Approved test cases"}>
      <table className="plan-table rx-plan-table">
        <thead>
          <tr>
            {editable && (
              <th scope="col" className="rx-check-col">
                <span className="visually-hidden">Include</span>
              </th>
            )}
            <th scope="col">Component / test case</th>
            <th scope="col">Type</th>
            <th scope="col">Priority</th>
            <th scope="col" className="rx-hide-narrow">
              Expected result
            </th>
          </tr>
        </thead>
        <tbody>
          {plan.pages.map((pp) => {
            const cases = pp.components.flatMap((c) => c.testCases.filter((tc) => !onlyIncluded || tc.included));
            if (onlyIncluded && cases.length === 0) return null;
            const pageCases = pp.components.flatMap((c) => c.testCases);
            const allOn = pageCases.length > 0 && pageCases.every((tc) => tc.included);
            return (
              <Fragment key={pp.pageId}>
                <tr className="page-divider">
                  <td colSpan={cols}>
                    <span className="rx-page-row">
                      <span className="break">{pathOf(pp.url)}</span>
                      {editable && pageCases.length > 0 && (
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => onChange?.(setIncluded(plan, (_tc, pageId) => pageId === pp.pageId, !allOn))}
                        >
                          {allOn ? "Exclude all on this page" : "Include all on this page"}
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
                {pp.error && (
                  <tr>
                    <td colSpan={cols} className="bad">
                      Analysis failed: {pp.error}
                    </td>
                  </tr>
                )}
                {pp.components.map((c) =>
                  c.testCases
                    .filter((tc) => !onlyIncluded || tc.included)
                    .map((tc) => (
                      <tr key={tc.id} className={tc.included ? "" : "rx-excluded"}>
                        {editable && (
                          <td>
                            <input
                              type="checkbox"
                              checked={tc.included}
                              aria-label={`Include: ${c.name} — ${tc.description}`}
                              onChange={() => onChange?.(setIncluded(plan, (t) => t.id === tc.id, (t) => !t.included))}
                            />
                          </td>
                        )}
                        <td>
                          <strong>{c.name}</strong> — {tc.description}
                          {tc.steps.length > 0 && (
                            <details className="rx-inline-details">
                              <summary>{plural(tc.steps.length, "step")}</summary>
                              <ol className="rx-plain-list rx-numbered">
                                {tc.steps.map((s, i) => (
                                  <li key={i}>{s}</li>
                                ))}
                              </ol>
                            </details>
                          )}
                          <div className="rx-show-narrow mono-dim">Expected: {tc.expectedResult}</div>
                        </td>
                        <td>
                          <span className={`badge ${tc.type}`}>{tc.type}</span>
                        </td>
                        <td>
                          <span className={`badge ${tc.priority}`}>{tc.priority}</span>
                        </td>
                        <td className="rx-hide-narrow">{tc.expectedResult}</td>
                      </tr>
                    ))
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

/**
 * Review gate: while the review action is awaiting input, edit the AI-suggested plan and
 * approve it; afterwards, show what was approved.
 */
export function ReviewView({
  status,
  plan,
  approved,
  submit,
  onSubmitted,
  aiPlanStatus,
}: {
  status: ActionStatus | undefined;
  /** The ai-plan result's plan (what the user edits). */
  plan: TestPlan | null;
  /** The review result's data, once approved. */
  approved: ReviewData | null;
  submit: SubmitPlan;
  onSubmitted?: () => void;
  aiPlanStatus?: ActionStatus;
}) {
  const [draft, setDraft] = useState<TestPlan | null>(plan);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    setDraft((d) => d ?? plan);
  }, [plan]);

  const cases = useMemo(() => (draft ? allCases(draft) : []), [draft]);
  const included = cases.filter((c) => c.included).length;

  if (approved && (status === "succeeded" || !status)) {
    const total = allCases(approved.plan).length;
    return (
      <div className="rx-view">
        <div className="rx-approved" role="status">
          <strong>{plural(approved.approvedCount, "test case")} approved</strong>
          {total > approved.approvedCount ? <span className="mono-dim"> · {total - approved.approvedCount} excluded</span> : null}. They are part of the
          exported suite.
        </div>
        {approved.approvedCount > 0 ? <PlanTable plan={approved.plan} editable={false} onlyIncluded /> : <StateEmpty>No test cases were approved.</StateEmpty>}
      </div>
    );
  }

  if (status === "awaiting_input") {
    if (sent) return <StateLoading>Approved — the run is continuing…</StateLoading>;
    if (!draft) {
      return aiPlanStatus === "failed" ? (
        <StateError>The AI plan failed, so there is nothing to review. Cancel the run or approve an empty plan from the API.</StateError>
      ) : (
        <StateLoading>Loading the suggested test cases…</StateLoading>
      );
    }
    const approve = async () => {
      setBusy(true);
      setError(null);
      const res = await submit(draft);
      setBusy(false);
      if (res.ok) {
        setSent(true);
        onSubmitted?.();
      } else setError(res.error ?? "Could not submit the review");
    };
    return (
      <div className="rx-view rx-review">
        <p className="empty-hint">
          Untick the test cases you don&apos;t want, then approve. Approved cases are compiled into the exported Playwright suite.
        </p>
        {draft.pages.length > 0 && draft.pages.every((p) => p.error) && (
          <StateError>Analysis failed on every page — check the API key and the Log tab.</StateError>
        )}
        {cases.length === 0 && !draft.pages.every((p) => p.error) ? <StateEmpty>The AI suggested no test cases.</StateEmpty> : null}
        <PlanTable plan={draft} editable onChange={setDraft} />
        <div className="review-bar" role="region" aria-label="Review actions">
          <span className="summary rx-review-count" aria-live="polite">
            <strong>{included}</strong> of {plural(cases.length, "test case")} included
          </span>
          <div className="actions">
            <button type="button" className="link-button" onClick={() => setDraft(setIncluded(draft, () => true, true))} disabled={busy}>
              Include all
            </button>
            <button type="button" className="link-button" onClick={() => setDraft(setIncluded(draft, () => true, false))} disabled={busy}>
              Exclude all
            </button>
            <button type="button" className="primary" onClick={approve} disabled={busy}>
              {busy ? "Approving…" : "Approve & continue"}
            </button>
          </div>
          {error && (
            <p className="bad rx-review-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    );
  }

  if (!status) return <StateEmpty>Add “Review test cases” to a run to edit the AI test plan before export.</StateEmpty>;
  if (status === "failed") return <StateError>The review step failed — see the Log tab.</StateError>;
  if (status === "skipped" || status === "cancelled") return <StateEmpty>The review step was {status}.</StateEmpty>;
  if (status === "succeeded") return <StateLoading>Loading the approved plan…</StateLoading>;
  return <StateLoading>Waiting for the AI-suggested test cases… the run pauses here for your review.</StateLoading>;
}

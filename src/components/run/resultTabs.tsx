"use client";

import type { ReactNode } from "react";
import type { Finding } from "@/lib/actions/types";
import type {
  A11yData,
  AiPlanData,
  AuthChecksData,
  IdorData,
  InjectionData,
  RateLimitsData,
  FlowsData,
  FlowTestsData,
  FormValidationData,
  FuzzData,
  HeadersData,
  LinksData,
  NegativePathsData,
  PerformanceData,
  ResponsiveData,
  ReviewData,
  RunSuiteData,
  SmokeData,
  SuiteData,
  VisualData,
} from "@/lib/actions/results";
import type { TestRecord } from "@/lib/steps/types";
import type { ActionState, RunState } from "@/lib/runs/types";
import {
  A11yView,
  AuthChecksView,
  FindingsTable,
  FlowsView,
  FlowTestsView,
  FormValidationView,
  FuzzView,
  HeadersView,
  IdorView,
  InjectionView,
  LinksView,
  NegativePathsView,
  PerformanceView,
  RateLimitsView,
  ResponsiveView,
  ReviewView,
  SmokeView,
  StateEmpty,
  StateError,
  StateLoading,
  SuiteView,
  TestsView,
  VisualView,
  postReview,
  type TestSource,
  type TestTotal,
} from "@/components/results";
import type { ResultSlot } from "./useActionResults";

/** Actions with their own tab (an action-specific view above that action's findings). */
export const ACTION_VIEW_IDS = ["smoke", "links", "form-validation", "headers", "flows", "flow-tests", "negative-paths", "fuzz", "a11y", "performance", "responsive", "visual", "auth-checks", "idor", "injection", "rate-limits"];
/** Actions that may produce test records (data.records). Any other action that does is picked up too. */
const TEST_ACTION_IDS = ["smoke", "form-validation", "flow-tests", "negative-paths", "run-suite"];
const MAP_ACTIONS = new Set(["discover", "extract"]);

export interface Derived {
  actionLabels: Record<string, string>;
  findings: Finding[];
  findingsLoading: boolean;
  testSources: TestSource[];
  testTotals: TestTotal[];
  failing: TestRecord[];
  hasFindingsTab: boolean;
  hasTestsTab: boolean;
  viewTabs: ActionState[];
  hasReview: boolean;
  hasSuite: boolean;
  reviewWaiting: boolean;
}

/** Everything the Phase 2 tabs need, derived from the run, the loaded results and live findings. */
export function derive(run: RunState, slots: Record<string, ResultSlot>, liveFindings: Finding[]): Derived {
  const actionLabels = Object.fromEntries(run.actions.map((a) => [a.id, a.label]));
  const present = new Set(run.actions.map((a) => a.id));

  // Final findings from result.json win over the live stream (same ids).
  const byId = new Map<string, Finding>();
  for (const f of liveFindings) byId.set(f.id, f);
  for (const slot of Object.values(slots)) for (const f of slot.result?.findings ?? []) byId.set(f.id, f);
  const findings = Array.from(byId.values());
  const findingsLoading = Object.values(slots).some((s) => s.status === "loading");

  const testSources: TestSource[] = [];
  const testTotals: TestTotal[] = [];
  for (const a of run.actions) {
    const data = slots[a.id]?.result?.data as { records?: TestRecord[] } | undefined;
    const records = Array.isArray(data?.records) ? data!.records : [];
    if (records.length) {
      testSources.push({ actionId: a.id, label: a.id === "run-suite" ? `${a.label} (plain Playwright)` : a.label, records });
    }
    const t = a.summary?.tests;
    if (t) testTotals.push({ actionId: a.id, label: a.label, ...t });
    else if (records.length) {
      testTotals.push({
        actionId: a.id,
        label: a.label,
        passed: records.filter((r) => r.status === "passed").length,
        failed: records.filter((r) => r.status === "failed").length,
        skipped: records.filter((r) => r.status === "skipped").length,
      });
    }
  }
  const failing = testSources.flatMap((s) => s.records.filter((r) => r.status === "failed"));

  return {
    actionLabels,
    findings,
    findingsLoading,
    testSources,
    testTotals,
    failing,
    hasFindingsTab: run.actions.some((a) => !MAP_ACTIONS.has(a.id)) || findings.length > 0,
    hasTestsTab: TEST_ACTION_IDS.some((id) => present.has(id)) || testSources.length > 0,
    viewTabs: run.actions.filter((a) => ACTION_VIEW_IDS.includes(a.id)),
    hasReview: present.has("review"),
    hasSuite: present.has("export-suite") || present.has("run-suite"),
    reviewWaiting: run.actions.some((a) => a.id === "review" && a.status === "awaiting_input"),
  };
}

/** Loading / error / not-yet states for one action's result. */
function gate(action: ActionState | undefined, slot: ResultSlot | undefined, render: (data: any) => ReactNode): ReactNode {
  if (!action) return <StateEmpty>This action is not part of the run.</StateEmpty>;
  if (slot?.status === "error") return <StateError>{slot.error}</StateError>;
  if (slot?.result) return render(slot.result.data);
  switch (action.status) {
    case "pending":
      return <StateLoading>Waiting to start…</StateLoading>;
    case "running":
      return (
        <StateLoading>
          Running{action.progress?.total ? ` — ${action.progress.done}/${action.progress.total}` : ""}
          {action.progress?.message ? ` · ${action.progress.message}` : "…"}
        </StateLoading>
      );
    case "failed":
      return <StateError>{action.label} failed{action.error ? `: ${action.error}` : ""}. See the Log tab.</StateError>;
    case "skipped":
      return <StateEmpty>{action.label} was skipped{action.skipReason ? `: ${action.skipReason}` : ""}.</StateEmpty>;
    case "cancelled":
      return <StateEmpty>{action.label} was cancelled.</StateEmpty>;
    default:
      return <StateLoading>Loading results…</StateLoading>;
  }
}

export function FindingsTab({ runId, d, pageUrls }: { runId: string; d: Derived; pageUrls: Record<string, string> }) {
  return (
    <FindingsTable
      runId={runId}
      findings={d.findings.length === 0 && d.findingsLoading ? null : d.findings}
      actionLabels={d.actionLabels}
      pageUrls={pageUrls}
      emptyText="No findings yet. Findings appear here live as each check runs."
    />
  );
}

export function TestsTab({ runId, d, run }: { runId: string; d: Derived; run: RunState }) {
  const running = run.actions.some((a) => TEST_ACTION_IDS.includes(a.id) && ["pending", "running"].includes(a.status));
  return (
    <TestsView
      runId={runId}
      sources={d.testSources}
      loading={d.findingsLoading}
      actionLabels={d.actionLabels}
      emptyText={running ? "Test results appear here as each test action finishes." : "No test results in this run."}
    />
  );
}

/** One action's tab: its specific view, then its findings. */
export function ActionTab({
  runId,
  run,
  action,
  slots,
  d,
  pageUrls,
}: {
  runId: string;
  run: RunState;
  action: ActionState;
  slots: Record<string, ResultSlot>;
  d: Derived;
  pageUrls: Record<string, string>;
}) {
  const slot = slots[action.id];
  const view = gate(action, slot, (data) => {
    switch (action.id) {
      case "smoke":
        return <SmokeView data={data as SmokeData} />;
      case "links":
        return <LinksView data={data as LinksData} pageUrls={pageUrls} />;
      case "headers":
        return <HeadersView data={data as HeadersData} />;
      case "form-validation":
        return <FormValidationView data={data as FormValidationData} hostLabel={run.safety.hostLabel} />;
      case "flows":
        return <FlowsView data={data as FlowsData} hostLabel={run.safety.hostLabel} />;
      case "flow-tests":
        return <FlowTestsView runId={runId} data={data as FlowTestsData} label={action.label} />;
      case "negative-paths": {
        const flows = (slots["flow-tests"]?.result?.data as FlowTestsData | undefined)?.flows ?? [];
        const records = (data as NegativePathsData).records ?? [];
        return (
          <>
            <NegativePathsView data={data as NegativePathsData} flowNames={Object.fromEntries(flows.map((f) => [f.id, f.name]))} />
            {records.length > 0 && (
              <>
                <h3 className="sub-head">Step detail</h3>
                <TestsView runId={runId} sources={[{ actionId: action.id, label: action.label, records }]} />
              </>
            )}
          </>
        );
      }
      case "fuzz":
        return <FuzzView data={data as FuzzData} hostLabel={run.safety.hostLabel} />;
      case "a11y":
        return <A11yView data={data as A11yData} />;
      case "performance":
        return <PerformanceView data={data as PerformanceData} />;
      case "responsive":
        return <ResponsiveView runId={runId} data={data as ResponsiveData} />;
      case "visual":
        return <VisualView runId={runId} data={data as VisualData} />;
      case "auth-checks":
        return <AuthChecksView data={data as AuthChecksData} />;
      case "idor":
        return <IdorView data={data as IdorData} />;
      case "injection":
        return <InjectionView data={data as InjectionData} hostLabel={run.safety.hostLabel} />;
      case "rate-limits":
        return <RateLimitsView data={data as RateLimitsData} />;
      default:
        return null;
    }
  });
  const findings = d.findings.filter((f) => f.actionId === action.id);
  return (
    <div>
      {view}
      <h3 className="sub-head">Findings</h3>
      <FindingsTable
        runId={runId}
        findings={findings.length === 0 && slot?.status === "loading" ? null : findings}
        pageUrls={pageUrls}
        singleAction
        tableLabel={`${action.label} findings`}
        emptyText={action.status === "succeeded" ? `${action.label} found no issues.` : "Findings appear here as the action runs."}
      />
    </div>
  );
}

export function ReviewTab({ runId, run, slots, onSubmitted }: { runId: string; run: RunState; slots: Record<string, ResultSlot>; onSubmitted: () => void }) {
  const review = run.actions.find((a) => a.id === "review");
  const aiPlan = run.actions.find((a) => a.id === "ai-plan");
  const plan = (slots["ai-plan"]?.result?.data as AiPlanData | undefined)?.plan ?? null;
  const approved = (slots.review?.result?.data as ReviewData | undefined) ?? null;
  if (slots["ai-plan"]?.status === "error") return <StateError>{slots["ai-plan"].error}</StateError>;
  return (
    <ReviewView
      key={`${runId}-${review?.startedAt ?? ""}`}
      status={review?.status}
      aiPlanStatus={aiPlan?.status}
      plan={plan}
      approved={approved}
      submit={postReview(runId)}
      onSubmitted={onSubmitted}
    />
  );
}

export function SuiteTab({ runId, run, slots, d }: { runId: string; run: RunState; slots: Record<string, ResultSlot>; d: Derived }) {
  const status = (id: string) => run.actions.find((a) => a.id === id)?.status;
  const err = slots["export-suite"]?.status === "error" ? slots["export-suite"].error : slots["run-suite"]?.status === "error" ? slots["run-suite"].error : null;
  return (
    <>
      {err && <StateError>{err}</StateError>}
      <SuiteView
        runId={runId}
        suite={(slots["export-suite"]?.result?.data as SuiteData | undefined) ?? null}
        runSuite={(slots["run-suite"]?.result?.data as RunSuiteData | undefined) ?? null}
        suiteStatus={status("export-suite")}
        runSuiteStatus={status("run-suite")}
        actionLabels={d.actionLabels}
      />
    </>
  );
}

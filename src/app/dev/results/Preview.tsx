"use client";

import { useState, type ReactNode } from "react";
import {
  FileUrlContext,
  FindingsTable,
  FormValidationView,
  HeadersView,
  LinksView,
  ModeBanner,
  ReviewView,
  RunHealth,
  SmokeView,
  SuiteView,
  TestsView,
  type FileResolver,
  type SubmitPlan,
  type TestSource,
} from "@/components/results";
import type { Finding } from "@/lib/actions/types";
import {
  SAMPLE_PAGES,
  SAMPLE_RUN_ID,
  aiPlanResult,
  exportSuiteResult,
  formValidationResult,
  headersResult,
  linksResult,
  reviewResult,
  runSuiteResult,
  sampleResults,
  sampleRun,
  smokeResult,
} from "../../../../tests/fixtures/results";

// Sample screenshots don't exist on disk: draw a labelled placeholder instead of a broken image.
const placeholder: FileResolver = (_runId, rel) => {
  if (!/\.(png|jpe?g|webp)$/i.test(rel)) return `#sample-file:${rel}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 480 300"><rect width="480" height="300" fill="#efeeea"/><rect x="16" y="16" width="448" height="36" fill="#d9d7d0"/><rect x="16" y="68" width="300" height="14" fill="#d9d7d0"/><rect x="16" y="92" width="380" height="14" fill="#d9d7d0"/><rect x="16" y="140" width="200" height="34" fill="#f5e8e6" stroke="#a83b32"/><text x="240" y="250" font-family="monospace" font-size="13" fill="#5b5f68" text-anchor="middle">sample screenshot: ${rel.replace(/[<&>"]/g, "")}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
};

const actionLabels = Object.fromEntries(sampleRun.actions.map((a) => [a.id, a.label]));
const pageUrls: Record<string, string> = { ...SAMPLE_PAGES };
const allFindings: Finding[] = Object.values(sampleResults).flatMap((r) => r.findings);
const testSources: TestSource[] = [
  { actionId: "smoke", label: "Smoke", records: smokeResult.data.records },
  { actionId: "form-validation", label: "Form validation", records: formValidationResult.data.records },
  { actionId: "run-suite", label: "Run exported suite (plain Playwright)", records: runSuiteResult.data.records },
];
const testTotals = sampleRun.actions
  .filter((a) => a.summary?.tests)
  .map((a) => ({ actionId: a.id, label: a.label, ...a.summary!.tests! }));

function Section({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section className="panel rx-dev-section" id={id} aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`}>{title}</h2>
      {note && <p className="empty-hint">{note}</p>}
      {children}
    </section>
  );
}

const SECTIONS: [string, string][] = [
  ["overview", "Overview"],
  ["findings", "FindingsTable"],
  ["findings-states", "Findings states"],
  ["tests", "TestsView"],
  ["smoke", "SmokeView"],
  ["links", "LinksView"],
  ["headers", "HeadersView"],
  ["form-validation", "FormValidationView"],
  ["suite", "SuiteView"],
  ["review", "Review gate"],
  ["review-approved", "Review approved"],
];

export default function Preview() {
  const [fail, setFail] = useState(false);
  const [reviewKey, setReviewKey] = useState(0);
  const submit: SubmitPlan = async () => {
    await new Promise((r) => setTimeout(r, 400));
    return fail ? { ok: false, error: "That action is not waiting for input" } : { ok: true };
  };

  return (
    <FileUrlContext.Provider value={placeholder}>
      <div className="app-shell wide">
        <div className="masthead">
          <h1>Result views — dev preview</h1>
          <span className="tag">sample data from tests/fixtures/results · run {SAMPLE_RUN_ID}</span>
        </div>
        <nav className="rx-dev-toc" aria-label="Sections">
          {SECTIONS.map(([id, label]) => (
            <a key={id} href={`#${id}`}>
              {label}
            </a>
          ))}
        </nav>

        <Section id="overview" title="Overview: findings by severity and test totals">
          <RunHealth findings={allFindings} tests={testTotals} failing={testSources.flatMap((s) => s.records.filter((r) => r.status === "failed"))} />
        </Section>

        <Section id="findings" title="FindingsTable (all actions)">
          <FindingsTable runId={SAMPLE_RUN_ID} findings={allFindings} actionLabels={actionLabels} pageUrls={pageUrls} />
        </Section>

        <Section id="findings-states" title="Findings: single action, loading, error and empty states">
          <FindingsTable runId={SAMPLE_RUN_ID} findings={linksResult.findings} pageUrls={pageUrls} singleAction tableLabel="Link check findings" />
          <FindingsTable runId={SAMPLE_RUN_ID} findings={null} />
          <FindingsTable runId={SAMPLE_RUN_ID} findings={[]} error="Could not load the smoke results: HTTP 500" />
          <FindingsTable runId={SAMPLE_RUN_ID} findings={[]} emptyText="Headers & cookies found no issues." />
        </Section>

        <Section id="tests" title="TestsView (smoke, form validation and the exported suite)">
          <TestsView runId={SAMPLE_RUN_ID} sources={testSources} actionLabels={actionLabels} />
        </Section>

        <Section id="smoke" title="SmokeView">
          <SmokeView data={smokeResult.data} />
        </Section>

        <Section id="links" title="LinksView">
          <LinksView data={linksResult.data} pageUrls={pageUrls} />
        </Section>

        <Section id="headers" title="HeadersView">
          <HeadersView data={headersResult.data} />
        </Section>

        <Section id="form-validation" title="FormValidationView (read-only on production)">
          <FormValidationView data={formValidationResult.data} hostLabel="production" />
          <h3 className="sub-head">Banner in full mode</h3>
          <ModeBanner mode="full" hostLabel="staging" />
        </Section>

        <Section id="suite" title="SuiteView (export-suite + run-suite)">
          <SuiteView
            runId={SAMPLE_RUN_ID}
            suite={exportSuiteResult.data}
            runSuite={runSuiteResult.data}
            suiteStatus="succeeded"
            runSuiteStatus="succeeded"
            actionLabels={actionLabels}
          />
        </Section>

        <Section id="review" title="Review gate (review action awaiting input)" note="Approve posts { input: { plan } } to /api/runs/<id>/actions/review/input; here it is simulated.">
          <div className="map-toolbar">
            <label className="inline-check">
              <input type="checkbox" checked={fail} onChange={(e) => setFail(e.target.checked)} /> Simulate a 409 from the server
            </label>
            <button type="button" className="secondary" onClick={() => setReviewKey((k) => k + 1)}>
              Reset
            </button>
          </div>
          <ReviewView key={reviewKey} status="awaiting_input" plan={aiPlanResult.data.plan} approved={null} submit={submit} />
        </Section>

        <Section id="review-approved" title="Review approved">
          <ReviewView status="succeeded" plan={aiPlanResult.data.plan} approved={reviewResult.data} submit={submit} />
        </Section>
      </div>
    </FileUrlContext.Provider>
  );
}

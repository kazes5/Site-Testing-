// A sample ReportModel (src/lib/report/types.ts) for the frontend's report page, built from the
// same sample run and action results as the rest of this folder so the numbers line up. The UI
// expert's richer sample lives in tests/fixtures/report/ after the merge; this one only has to
// exercise the page (both editions, branding, every section shape).
import type { Finding, Severity } from "../../../src/lib/actions/types";
import { SEVERITIES } from "../../../src/lib/actions/types";
import { ruleInfo } from "../../../src/lib/report/rules";
import type { ReportBranding, ReportFindingGroup, ReportIssue, ReportModel, ReportPageRow, ReportSection } from "../../../src/lib/report/types";
import { SAMPLE_PAGES, type SamplePageId } from "./common";
import { formValidationResult, sampleResults, sampleRun } from "./index";

const WEIGHT: Record<Severity, number> = { critical: 5, serious: 3, moderate: 2, minor: 1, info: 0 };
const CATEGORY: Record<string, string> = {
  discover: "Mapping",
  extract: "Mapping",
  smoke: "Functional",
  links: "Functional",
  "form-validation": "Functional",
  headers: "Security",
  "ai-plan": "Suite",
  review: "Suite",
  "export-suite": "Suite",
  "run-suite": "Suite",
};
const METHOD: Record<string, string> = {
  discover: "Reads robots.txt and the sitemap, then crawls every same-site link in a real browser.",
  extract: "Lists every form, field, button and link on each page.",
  smoke: "Opens every page and checks it loads without errors, broken images or failed requests.",
  links: "Follows every link and reports the ones that lead nowhere or bounce through redirects.",
  "form-validation": "Tries each form with empty and wrongly formatted values and checks a helpful error appears and nothing is sent.",
  headers: "Checks the security settings the server sends with each page, and the flags on its cookies.",
  "ai-plan": "An AI model suggests test cases from each page's screenshot and elements.",
  review: "A person reviews the suggested test cases before they run.",
  "export-suite": "Turns every test into a Playwright project you can run yourself.",
  "run-suite": "Runs the exported project with plain Playwright to prove it works outside this tool.",
};

const pageOf = (f: Finding) => f.pageId ?? f.url ?? "";

function groups(findings: Finding[]): ReportFindingGroup[] {
  const byRule = new Map<string, Finding[]>();
  for (const f of findings) byRule.set(f.ruleId, [...(byRule.get(f.ruleId) ?? []), f]);
  return Array.from(byRule.values())
    .map((items) => {
      const top = [...items].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity))[0];
      const info = ruleInfo(top.ruleId);
      return {
        ruleId: top.ruleId,
        severity: top.severity,
        title: top.title,
        plainTitle: info.plainTitle === info.title ? top.title : info.plainTitle,
        whatItMeans: info.whatItMeans || top.description,
        whyItMatters: info.whyItMatters || "Visitors may hit errors or lose trust in the site.",
        impact: info.impact || "Some visitors are affected.",
        recommendation: top.recommendation,
        helpUrl: top.helpUrl,
        occurrences: items.reduce((a, f) => a + (f.occurrences ?? 1), 0),
        affected: items.map((f) => ({
          pageId: f.pageId,
          url: f.url,
          locator: f.locator,
          evidence: f.evidence
            ? {
                snippet: f.evidence.snippet,
                screenshot: f.evidence.screenshot,
                value: f.evidence.value,
                request: f.evidence.request !== undefined ? JSON.stringify(f.evidence.request) : undefined,
              }
            : undefined,
        })),
      };
    })
    .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || b.occurrences - a.occurrences);
}

const allFindings = Object.values(sampleResults).flatMap((r) => r.findings);
const findingCounts = Object.fromEntries(SEVERITIES.map((s) => [s, allFindings.filter((f) => f.severity === s).length])) as Record<Severity, number>;
const tests = Object.values(sampleResults).reduce(
  (t, r) => ({
    passed: t.passed + (r.summary.tests?.passed ?? 0),
    failed: t.failed + (r.summary.tests?.failed ?? 0),
    skipped: t.skipped + (r.summary.tests?.skipped ?? 0),
  }),
  { passed: 0, failed: 0, skipped: 0 }
);

const topIssues: ReportIssue[] = (() => {
  const byRule = new Map<string, Finding[]>();
  for (const f of allFindings) byRule.set(f.ruleId, [...(byRule.get(f.ruleId) ?? []), f]);
  return Array.from(byRule.values())
    .map((items) => {
      const g = groups(items)[0];
      const pages = new Set(items.map(pageOf).filter(Boolean)).size || 1;
      return { g, actionId: items[0].actionId, pages, score: WEIGHT[g.severity] * pages };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.g.ruleId.localeCompare(b.g.ruleId))
    .slice(0, 10)
    .map(({ g, actionId, pages }, i) => ({
      rank: i + 1,
      ruleId: g.ruleId,
      actionId,
      severity: g.severity,
      title: g.title,
      plainTitle: g.plainTitle,
      whatItMeans: g.whatItMeans,
      recommendation: g.recommendation,
      pages,
      occurrences: g.occurrences,
    }));
})();

const sections: ReportSection[] = sampleRun.actions.map((a) => {
  const r = sampleResults[a.id];
  const visuals: ReportSection["visuals"] = [];
  if (a.id === "form-validation") {
    const form = formValidationResult.data.forms[0];
    const kinds = Array.from(new Set(form.cases.map((c) => c.kind)));
    const fields = Array.from(new Set(form.cases.map((c) => c.field ?? "(form)")));
    visuals.push({
      kind: "table",
      title: `Validation cases for ${form.formId} on ${new URL(form.url).pathname}`,
      table: {
        columns: ["Field", ...kinds],
        rows: fields.map((field) => [field, ...kinds.map((k) => form.cases.find((c) => (c.field ?? "(form)") === field && c.kind === k)?.passed ? "pass" : "–")]),
      },
    });
    visuals.push({ kind: "screenshot", title: "Form submitted with no validation", file: "actions/form-validation/failures/signup-nv-1.png", edition: "technical" });
  }
  if (a.id === "smoke") visuals.push({ kind: "screenshot", title: "Server error page", file: "actions/smoke/failures/qa-server-error.png" });
  return {
    actionId: a.id,
    label: a.label,
    category: CATEGORY[a.id] ?? "Other",
    status: a.status,
    method: METHOD[a.id] ?? "",
    metrics: (a.summary?.metrics ?? []).map((m) => ({ label: m.label, value: m.value, tone: m.tone })),
    tests: r?.summary.tests,
    findings: groups(r?.findings ?? []),
    visuals,
  };
});

const pageIds = Object.keys(SAMPLE_PAGES) as SamplePageId[];
const rows: ReportPageRow[] = pageIds.map((id, i) => ({
  pageId: id,
  url: SAMPLE_PAGES[id],
  title: id === "qa" ? "QA home" : id.replace(/^qa-/, "").replace(/-/g, " "),
  status: id === "qa-missing" ? 404 : id === "qa-server-error" ? 500 : 200,
  depth: i === 0 ? 0 : 1,
  foundVia: i === 0 ? ["seed"] : ["link"],
  findings: allFindings.filter((f) => f.pageId === id).length,
  forms: id.startsWith("qa-signup") ? 1 : id === "qa-account" ? 2 : 0,
  screenshot: `pages/${id}.png`,
}));

export const sampleBranding: ReportBranding = {
  clientName: "Example Co.",
  preparedBy: "QA team, Site Explorer",
  intro: "This report summarises an automated check of the QA section of the Example Co. website, run in read-only mode.",
};

const t = (min: number) => `2026-12-01T09:${String(30 + min).padStart(2, "0")}:00.000Z`;

/** A finished report for the sample run (GET /api/runs/<id>/report?format=json). */
export const sampleReport: ReportModel = {
  version: 1,
  generatedAt: t(7),
  toolVersion: "0.1.0",
  run: {
    runId: sampleRun.runId,
    url: sampleRun.url,
    finalOrigin: new URL(sampleRun.url).origin,
    host: sampleRun.safety.host,
    hostLabel: sampleRun.safety.hostLabel,
    status: sampleRun.status,
    startedAt: sampleRun.startedAt,
    finishedAt: sampleRun.finishedAt,
    durationMs: new Date(sampleRun.finishedAt!).getTime() - new Date(sampleRun.startedAt!).getTime(),
    headless: true,
    settings: sampleRun.settings,
  },
  safety: {
    attestedAt: sampleRun.safety.attestedAt,
    interactiveMode: "read-only",
    intrusiveAllowed: false,
    optIns: sampleRun.safety.optIns,
    confirmedHost: null,
    productionNotice: null,
  },
  actions: sampleRun.actions.map((a) => ({ id: a.id, label: a.label, category: CATEGORY[a.id] ?? "Other", status: a.status, autoIncluded: a.autoIncluded, options: a.options })),
  summary: {
    scores: [
      { category: "Functional", score: 58, basis: "100 minus severity-weighted findings per page, smoke + links + form validation" },
      { category: "Robustness", score: null, basis: "Nothing in this category ran" },
      { category: "Accessibility", score: null, basis: "Nothing in this category ran" },
      { category: "Performance", score: null, basis: "Nothing in this category ran" },
      { category: "Security", score: 41, basis: "Share of checked headers graded ok, minus cookie-flag findings" },
    ],
    tests,
    findingCounts,
    topIssues,
    narrative: {
      text: `We checked ${rows.length} pages of ${sampleRun.safety.host}. ${tests.failed} of ${tests.passed + tests.failed + tests.skipped} tests failed and we found ${allFindings.length} issues, ${findingCounts.serious} of them serious. The most important: broken links, a page that returns a server error and forms that accept invalid input.`,
      source: "template",
    },
  },
  siteMap: {
    pages: rows.length,
    sources: { seed: 1, sitemap: 0, link: rows.length - 1 },
    robotsFound: true,
    sitemapUrls: 0,
    notCrawled: { dangerous: 1, "off-origin": 2 },
    dangerousSkipped: [{ url: `${new URL(sampleRun.url).origin}/qa/logout`, label: "Sign out", matched: "sign out" }],
    graphImage: "report/site-map.png",
    rows,
  },
  sections,
  pages: rows.map((r) => ({
    pageId: r.pageId,
    url: r.url,
    title: r.title,
    status: r.status,
    screenshot: r.screenshot,
    forms: r.pageId.startsWith("qa-signup")
      ? [{ id: "signup", method: "post", action: "/qa/signup", fields: [{ label: "Email", name: "email", type: "email", required: true }, { label: "Password", name: "password", type: "password", required: true }] }]
      : [],
    findings: allFindings
      .filter((f) => f.pageId === r.pageId)
      .map((f) => ({ ruleId: f.ruleId, actionId: f.actionId, severity: f.severity, title: f.title, plainTitle: ruleInfo(f.ruleId).plainTitle, locator: f.locator })),
  })),
  methodology: {
    checks: sections.map((s) => ({ actionId: s.actionId, label: s.label, text: s.method })),
    limits: [
      "Automated checks cover part of what a person would test; they don't replace a manual review.",
      "The site was tested live and read-only: forms were never actually submitted.",
    ],
  },
  branding: sampleBranding,
};

/** The same report with branding removed. */
export const sampleReportNoBranding: ReportModel = { ...sampleReport, branding: null };

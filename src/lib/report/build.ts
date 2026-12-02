// buildReport (PLAN.md §11): reads a finished run folder and builds the report model that
// every format and both editions are rendered from. The helpers live in ./model/:
//   load      run.json, sitemap.json, graph.json, actions/*/result.json, events.ndjson, branding
//   catalog   section order, categories, method and methodology texts, known limits
//   pages     which pages each (grouped) finding affects
//   scores    category scores with their basis
//   issues    findings grouped by rule, ranked top issues
//   sections  one section per action, with visuals
//   siteMap   site map summary and per-page appendix
//   safety    the production notice
//   narrative template summary, AI-written when a provider is configured
// Nothing secret is copied: URLs go through redactUrl, free text through redactText, and
// cookie values, password values and auth headers are never read from the results at all.
import type { AnalyzerProvider } from "../analyzer";
import { resolveProvider } from "../analyzer";
import type { Finding, Severity } from "../actions/types";
import { SEVERITIES } from "../actions/types";
import type { ActionState } from "../runs/types";
import { redactDeep, redactUrl } from "../safety/redact";
import pkg from "../../../package.json";
import type { ReportActionMeta, ReportModel } from "./types";
import { actionCategory, catalogEntry, catalogIndex, KNOWN_LIMITS } from "./model/catalog";
import { rankTopIssues, SEVERITY_RANK } from "./model/issues";
import { loadRunInputs, RunInputs } from "./model/load";
import { buildNarrative, NarrativeFacts } from "./model/narrative";
import { findingPagesResolver } from "./model/pages";
import { productionNotice } from "./model/safety";
import { computeScores } from "./model/scores";
import { buildSection } from "./model/sections";
import { buildAppendix, buildPageFindings, buildSiteMap } from "./model/siteMap";
import { plural, redactText } from "./model/text";

export interface BuildReportOptions {
  /**
   * LLM for the narrative. Omitted: the env-configured provider (ANTHROPIC_API_KEY, else
   * OPENROUTER_API_KEY), unless SE_REPORT_AI=off. null: always the template.
   */
  narrativeProvider?: AnalyzerProvider | null;
  aiTimeoutMs?: number;
  /** Fixed timestamp for generatedAt (tests). */
  now?: Date;
}

const NOT_COMPLETED = new Set(["failed", "skipped", "cancelled"]);

function emptyCounts(): Record<Severity, number> {
  return Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<Severity, number>;
}

function sortedActions(actions: ActionState[]): ActionState[] {
  return actions
    .map((a, i) => ({ a, i }))
    .sort((x, y) => catalogIndex(x.a.id) - catalogIndex(y.a.id) || x.i - y.i)
    .map((x) => x.a);
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

function defaultProvider(): AnalyzerProvider | null {
  if ((process.env.SE_REPORT_AI ?? "").toLowerCase() === "off") return null;
  return resolveProvider();
}

function methodology(inputs: RunInputs, actions: ActionState[]): ReportModel["methodology"] {
  const { state, sitemap } = inputs;
  const checks = actions.map((a) => {
    let text = catalogEntry(a.id)?.methodology ?? `${a.label}: no methodology text is available for this check.`;
    if (a.risk === "interactive") {
      text +=
        state.safety.interactiveMode === "read-only"
          ? " This run was read-only (production host without the form-submissions opt-in): no form was actually submitted."
          : " This run was in full interactive mode: valid form submissions were allowed, still under the dangerous-action guard; invalid test data is never let through.";
    }
    return { actionId: a.id, label: a.label, text };
  });

  const limits = [...KNOWN_LIMITS];
  const s = state.settings;
  if (sitemap) {
    const notCrawled = sitemap.skippedCount ?? sitemap.skipped?.length ?? 0;
    limits.push(
      `The crawl was limited to ${plural(s.maxPages, "page")} and a link depth of ${s.maxDepth}${
        notCrawled ? `; ${plural(notCrawled, "more address", "more addresses")} ${notCrawled === 1 ? "was" : "were"} found but not crawled (limits, filters, robots.txt or the dangerous-action list)` : ""
      }.${s.respectRobots ? " Addresses disallowed by robots.txt were not crawled." : ""}`
    );
  }
  const ids = new Set(actions.map((a) => a.id));
  if (ids.has("a11y")) limits.push("Automated accessibility testing covers roughly 30–40% of WCAG success criteria; a manual review is needed for the rest.");
  const intrusive = actions.some((a) => a.risk === "intrusive");
  if (actions.some((a) => actionCategory(a.id) === "Security")) {
    limits.push(
      intrusive
        ? "Security tests used harmless marker payloads only, within request caps; they show where defences are missing, not every possible vulnerability."
        : "Security checks were passive: they review how pages and cookies are configured and send no attack traffic, so they are not a penetration test."
    );
  }
  return { checks, limits };
}

/** Reads a finished run folder (run.json, sitemap.json, graph.json, actions/*\/result.json, report/branding.json) and builds the report model. */
export async function buildReport(runDir: string, opts: BuildReportOptions = {}): Promise<ReportModel> {
  const inputs = loadRunInputs(runDir);
  const { state, sitemap, graph, results } = inputs;
  const actions = sortedActions(state.actions);

  // ---------- totals (sums over the action results) ----------
  const findingCounts = emptyCounts();
  const tests = { passed: 0, failed: 0, skipped: 0 };
  const findings: Finding[] = [];
  for (const a of actions) {
    const r = results.get(a.id);
    if (!r) continue;
    for (const sev of SEVERITIES) findingCounts[sev] += r.summary.findingCounts[sev] ?? 0;
    // run-suite re-executes the exported copies of the other actions' tests; counting it
    // too would double every test. Its own numbers are shown in its section.
    if (a.id !== "run-suite") {
      tests.passed += r.summary.tests?.passed ?? 0;
      tests.failed += r.summary.tests?.failed ?? 0;
      tests.skipped += r.summary.tests?.skipped ?? 0;
    }
    for (const f of r.findings) findings.push({ ...f, actionId: f.actionId || a.id });
  }

  const pagesOf = findingPagesResolver(inputs);
  const topIssues = rankTopIssues(findings, pagesOf);
  const scores = computeScores(
    actions.map((a) => a.id),
    results
  );
  const pageFindings = buildPageFindings(inputs, findings, pagesOf);
  const appendix = buildAppendix(inputs, pageFindings);
  const siteMap = buildSiteMap(inputs, appendix);
  const notice = productionNotice(state);

  const startedMs = state.startedAt ? Date.parse(state.startedAt) : NaN;
  const finishedMs = state.finishedAt ? Date.parse(state.finishedAt) : NaN;
  const host = state.safety?.host || (() => {
    try {
      return new URL(state.url).hostname;
    } catch {
      return state.url;
    }
  })();

  const facts: NarrativeFacts = {
    host,
    date: state.startedAt ?? state.createdAt,
    runStatus: state.status,
    pages: sitemap?.pages.length ?? 0,
    checks: actions.filter((a) => results.has(a.id) && !["Mapping", "Suite"].includes(actionCategory(a.id))).map((a) => a.label),
    failedChecks: actions.filter((a) => NOT_COMPLETED.has(a.status)).map((a) => a.label),
    tests,
    findingCounts,
    // The narrative names the most severe of the ranked issues first (ties keep the ranking).
    topIssues: [...topIssues].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.rank - b.rank).map((i) => i.plainTitle),
    scores: scores.filter((s) => s.score !== null).map((s) => ({ category: s.category, score: s.score as number })),
    readOnlyForms: state.safety?.interactiveMode === "read-only" && actions.some((a) => a.risk === "interactive" && results.has(a.id)),
    productionNotice: !!notice,
  };
  const provider = opts.narrativeProvider === undefined ? defaultProvider() : opts.narrativeProvider;
  const narrative = await buildNarrative(facts, provider, {
    timeoutMs: opts.aiTimeoutMs,
    onError: (err) => console.warn(`[report] AI narrative failed, using the template: ${err instanceof Error ? err.message : String(err)}`),
  });

  const actionMeta: ReportActionMeta[] = actions.map((a) => ({
    id: a.id,
    label: a.label,
    category: actionCategory(a.id),
    status: a.status,
    autoIncluded: !!a.autoIncluded,
    options: redactDeep(a.options ?? null),
    ...(a.error ? { error: redactText(a.error, 1000) } : {}),
    ...(a.skipReason ? { skipReason: redactText(a.skipReason, 500) } : {}),
  }));

  return {
    version: 1,
    generatedAt: (opts.now ?? new Date()).toISOString(),
    toolVersion: String((pkg as { version?: string }).version ?? "unknown"),
    run: {
      runId: state.runId,
      url: redactUrl(state.url),
      finalOrigin: redactUrl(sitemap?.origin || graph?.origin || originOf(state.url)),
      host,
      hostLabel: state.safety?.hostLabel ?? "production",
      status: state.status,
      ...(state.startedAt ? { startedAt: state.startedAt } : {}),
      ...(state.finishedAt ? { finishedAt: state.finishedAt } : {}),
      ...(Number.isFinite(startedMs) && Number.isFinite(finishedMs) ? { durationMs: Math.max(0, finishedMs - startedMs) } : {}),
      headless: state.settings?.headless ?? true,
      settings: redactDeep(state.settings) as ReportModel["run"]["settings"],
    },
    safety: {
      attestedAt: state.safety?.attestedAt ?? state.createdAt,
      interactiveMode: state.safety?.interactiveMode ?? "read-only",
      intrusiveAllowed: !!state.safety?.intrusiveAllowed,
      optIns: { formSubmissions: !!state.safety?.optIns?.formSubmissions, intrusive: !!state.safety?.optIns?.intrusive },
      confirmedHost: state.safety?.confirmedHost ?? null,
      productionNotice: notice,
    },
    actions: actionMeta,
    summary: { scores, tests, findingCounts, topIssues, narrative },
    siteMap,
    sections: actions.map((a) => buildSection(a, results.get(a.id), inputs)),
    pages: appendix,
    methodology: methodology(inputs, actions),
    branding: inputs.branding,
  };
}

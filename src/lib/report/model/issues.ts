// Findings grouped by rule (section findings) and the ranked top issues of the executive
// summary: ranked by severity first (critical > serious > moderate > minor; info excluded),
// then pages affected, then occurrences; at most 10. (Severity × pages let minor issues present
// on every page outrank serious problems on a few pages.) Every text comes from the rule catalog, falling back to the finding.
import type { Finding, Severity } from "../../actions/types";
import { ruleInfo } from "../rules";
import type { ReportAffected, ReportFindingGroup, ReportIssue } from "../types";
import type { FindingPages } from "./pages";
import { redactText, redactUrls, requestText, runRelative, safeUrl } from "./text";

export const ISSUE_WEIGHT: Record<Severity, number> = { critical: 5, serious: 3, moderate: 2, minor: 1, info: 0 };
export const SEVERITY_RANK: Record<Severity, number> = { critical: 4, serious: 3, moderate: 2, minor: 1, info: 0 };
export const MAX_TOP_ISSUES = 10;
const MAX_AFFECTED = 50;

function maxSeverity(findings: Finding[]): Severity {
  return findings.reduce<Severity>((m, f) => (SEVERITY_RANK[f.severity] > SEVERITY_RANK[m] ? f.severity : m), "info");
}

function occurrencesOf(f: Finding): number {
  return Math.max(1, Number(f.occurrences) || 1);
}

function byRule(findings: Finding[]): Map<string, Finding[]> {
  const m = new Map<string, Finding[]>();
  for (const f of findings) m.set(f.ruleId, [...(m.get(f.ruleId) ?? []), f]);
  return m;
}

function affectedOf(f: Finding): ReportAffected {
  const e = f.evidence ?? {};
  const evidence: NonNullable<ReportAffected["evidence"]> = {};
  if (typeof e.snippet === "string" && e.snippet) evidence.snippet = redactText(e.snippet);
  const shot = runRelative(e.screenshot);
  if (shot) evidence.screenshot = shot;
  const req = requestText(e.request);
  if (req) evidence.request = req;
  if (typeof e.value === "number") evidence.value = e.value;
  else if (typeof e.value === "string") evidence.value = redactText(e.value, 500);
  return {
    ...(f.pageId ? { pageId: f.pageId } : {}),
    ...(f.url ? { url: safeUrl(f.url) } : {}),
    ...(f.locator ? { locator: redactUrls(f.locator).slice(0, 500) } : {}),
    ...(Object.keys(evidence).length ? { evidence } : {}),
  };
}

/** Section findings: one group per rule, most severe (then most frequent) first. */
export function groupFindings(findings: Finding[]): ReportFindingGroup[] {
  const groups: ReportFindingGroup[] = [];
  for (const [ruleId, list] of byRule(findings)) {
    const info = ruleInfo(ruleId);
    const first = list[0];
    const single = list.length === 1;
    groups.push({
      ruleId,
      severity: maxSeverity(list),
      title: single ? redactText(first.title, 300) : info.title,
      plainTitle: info.plainTitle,
      whatItMeans: info.whatItMeans || redactText(first.description, 1000),
      whyItMatters: info.whyItMatters,
      impact: info.impact,
      recommendation: single ? redactText(first.recommendation || info.recommendation, 1000) : info.recommendation || redactText(first.recommendation, 1000),
      ...(info.helpUrl || first.helpUrl ? { helpUrl: info.helpUrl ?? first.helpUrl } : {}),
      occurrences: list.reduce((a, f) => a + occurrencesOf(f), 0),
      affected: list.slice(0, MAX_AFFECTED).map(affectedOf),
    });
  }
  return groups.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || b.occurrences - a.occurrences || a.ruleId.localeCompare(b.ruleId));
}

interface RankedIssue extends Omit<ReportIssue, "rank"> {
  score: number;
}

/** Top issues across every action: one per rule, ranked by severity, then pages affected. */
export function rankTopIssues(findings: Finding[], pagesOf: (f: Finding) => FindingPages): ReportIssue[] {
  const ranked: RankedIssue[] = [];
  for (const [ruleId, list] of byRule(findings)) {
    const severity = maxSeverity(list);
    if (ISSUE_WEIGHT[severity] === 0) continue; // info is never a top issue
    const ids = new Set<string>();
    let unnamed = 0;
    for (const f of list) {
      const p = pagesOf(f);
      p.pageIds.forEach((id) => ids.add(id));
      unnamed += Math.max(0, p.count - p.pageIds.length);
    }
    const pages = Math.max(1, ids.size + unnamed);
    const info = ruleInfo(ruleId);
    const first = list[0];
    ranked.push({
      ruleId,
      actionId: first.actionId,
      severity,
      title: list.length === 1 ? redactText(first.title, 300) : info.title,
      plainTitle: info.plainTitle,
      whatItMeans: info.whatItMeans || redactText(first.description, 1000),
      recommendation: info.recommendation || redactText(first.recommendation, 1000),
      pages,
      occurrences: list.reduce((a, f) => a + occurrencesOf(f), 0),
      score: ISSUE_WEIGHT[severity] * pages,
    });
  }
  ranked.sort(
    (a, b) =>
      SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
      b.pages - a.pages ||
      b.occurrences - a.occurrences ||
      a.ruleId.localeCompare(b.ruleId)
  );
  return ranked.slice(0, MAX_TOP_ISSUES).map(({ score: _score, ...issue }, i) => ({ rank: i + 1, ...issue }));
}

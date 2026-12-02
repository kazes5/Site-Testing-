// Category scores (PLAN.md §11): Functional, Robustness, Accessibility, Performance,
// Security. One formula for every category, stated with its numbers in `basis`:
//
//   issue score = 100 − (20 × critical + 10 × serious + 4 × moderate + 1 × minor), at least 0
//                 counted per distinct issue (one grouped finding), info never deducts
//   score       = issue score, or the average of the issue score and the test pass rate
//                 (passed ÷ (passed + failed)) when the category's actions ran tests
//
// A category is null when none of its actions produced a result (not selected, failed,
// skipped or cancelled).
import type { ActionResultResponse } from "../../actions/results";
import type { Severity } from "../../actions/types";
import type { ReportScore } from "../types";
import { SCORE_CATEGORIES, scoreCategory } from "./catalog";
import { plural } from "./text";

export const SCORE_DEDUCTION: Record<Severity, number> = { critical: 20, serious: 10, moderate: 4, minor: 1, info: 0 };

export interface CategoryInput {
  category: string;
  actionIds: string[]; // actions of this category that were part of the run
  results: ActionResultResponse[]; // those that produced a result
}

export function computeScore(input: CategoryInput): ReportScore {
  const { category, actionIds, results } = input;
  if (results.length === 0) {
    return {
      category,
      score: null,
      basis: actionIds.length
        ? `Not scored: the ${category.toLowerCase()} checks in this run did not complete.`
        : `Not scored: no ${category.toLowerCase()} checks were part of this run.`,
    };
  }
  const counts: Record<Severity, number> = { critical: 0, serious: 0, moderate: 0, minor: 0, info: 0 };
  let passed = 0;
  let failed = 0;
  for (const r of results) {
    for (const s of Object.keys(counts) as Severity[]) counts[s] += r.summary.findingCounts[s] ?? 0;
    passed += r.summary.tests?.passed ?? 0;
    failed += r.summary.tests?.failed ?? 0;
  }
  const deduction = (Object.keys(counts) as Severity[]).reduce((a, s) => a + counts[s] * SCORE_DEDUCTION[s], 0);
  const issueScore = Math.max(0, 100 - deduction);
  const issueParts = (["critical", "serious", "moderate", "minor"] as Severity[])
    .filter((s) => counts[s] > 0)
    .map((s) => `${counts[s]} ${s} × ${SCORE_DEDUCTION[s]}`);
  const issueText = issueParts.length ? `100 − (${issueParts.join(" + ")}) = ${issueScore}` : "100 (no issues found)";

  const testsRun = passed + failed;
  if (testsRun === 0) {
    return {
      category,
      score: issueScore,
      basis: `Issue score: ${issueText}. Deductions per distinct issue: critical 20, serious 10, moderate 4, minor 1.`,
    };
  }
  const passRate = Math.round((passed / testsRun) * 100);
  const score = Math.round((issueScore + passRate) / 2);
  return {
    category,
    score,
    basis: `Average of the issue score (${issueText}) and the test pass rate (${passed} of ${plural(testsRun, "test")} passed = ${passRate}%) = ${score}. Deductions per distinct issue: critical 20, serious 10, moderate 4, minor 1.`,
  };
}

/** One score per PLAN §11 category, in that order. */
export function computeScores(actionIds: string[], results: Map<string, ActionResultResponse>): ReportScore[] {
  return SCORE_CATEGORIES.map((category) => {
    const ids = actionIds.filter((id) => scoreCategory(id) === category);
    return computeScore({ category, actionIds: ids, results: ids.map((id) => results.get(id)).filter((r): r is ActionResultResponse => !!r) });
  });
}

// Category scores: formula, stated basis, and null when nothing in the category ran.
import { describe, expect, it } from "vitest";
import type { ActionResultResponse } from "@/lib/actions/results";
import type { Severity } from "@/lib/actions/types";
import { scoreCategory } from "@/lib/report/model/catalog";
import { computeScore, computeScores, SCORE_DEDUCTION } from "@/lib/report/model/scores";

function res(actionId: string, counts: Partial<Record<Severity, number>>, tests?: { passed: number; failed: number; skipped: number }): ActionResultResponse {
  return {
    actionId,
    summary: { metrics: [], findingCounts: { critical: 0, serious: 0, moderate: 0, minor: 0, info: 0, ...counts }, ...(tests ? { tests } : {}) },
    findings: [],
    data: null,
  };
}

describe("computeScore", () => {
  it("is null with a reason when the category did not run or did not complete", () => {
    expect(computeScore({ category: "Security", actionIds: [], results: [] })).toEqual({
      category: "Security",
      score: null,
      basis: "Not scored: no security checks were part of this run.",
    });
    expect(computeScore({ category: "Security", actionIds: ["headers"], results: [] }).basis).toMatch(/did not complete/);
  });

  it("deducts per distinct issue by severity, never below 0, info free", () => {
    expect(SCORE_DEDUCTION).toEqual({ critical: 20, serious: 10, moderate: 4, minor: 1, info: 0 });
    const s = computeScore({ category: "Security", actionIds: ["headers"], results: [res("headers", { serious: 1, moderate: 2, minor: 3, info: 9 })] });
    expect(s.score).toBe(100 - 10 - 8 - 3);
    expect(s.basis).toBe("Issue score: 100 − (1 serious × 10 + 2 moderate × 4 + 3 minor × 1) = 79. Deductions per distinct issue: critical 20, serious 10, moderate 4, minor 1.");
    expect(computeScore({ category: "Security", actionIds: ["headers"], results: [res("headers", { critical: 6 })] }).score).toBe(0);
    expect(computeScore({ category: "Security", actionIds: ["headers"], results: [res("headers", {})] })).toMatchObject({ score: 100, basis: expect.stringMatching(/no issues found/) });
  });

  it("averages the issue score with the test pass rate when tests ran (skipped tests not counted)", () => {
    const s = computeScore({
      category: "Functional",
      actionIds: ["smoke", "links", "form-validation"],
      results: [res("smoke", { serious: 2 }, { passed: 8, failed: 2, skipped: 5 }), res("links", { minor: 1 }), res("form-validation", {}, { passed: 10, failed: 0, skipped: 0 })],
    });
    // issue 100 − 21 = 79; tests 18/20 = 90% → 84.5 → 85
    expect(s.score).toBe(85);
    expect(s.basis).toMatch(/18 of 20 tests passed = 90%/);
    expect(s.basis).toMatch(/= 79\)/);
    const onlySkipped = computeScore({ category: "Functional", actionIds: ["smoke"], results: [res("smoke", {}, { passed: 0, failed: 0, skipped: 4 })] });
    expect(onlySkipped.score).toBe(100);
    expect(onlySkipped.basis).not.toMatch(/pass rate/);
  });
});

describe("computeScores", () => {
  it("returns the five PLAN categories in order, mapping actions to categories", () => {
    const results = new Map([
      ["smoke", res("smoke", { serious: 1 })],
      ["headers", res("headers", { moderate: 1 })],
      ["discover", res("discover", { serious: 5 })], // mapping actions never score
      ["run-suite", res("run-suite", {}, { passed: 0, failed: 10, skipped: 0 })], // suite actions never score
    ]);
    const scores = computeScores(["discover", "smoke", "headers", "run-suite", "fuzz"], results);
    expect(scores.map((s) => [s.category, s.score])).toEqual([
      ["Functional", 90],
      ["Robustness", null],
      ["Accessibility", null],
      ["Performance", null],
      ["Security", 96],
    ]);
    expect(scores[1].basis).toMatch(/did not complete/); // fuzz was in the run without a result
    expect(scores[2].basis).toMatch(/no accessibility checks/);
  });

  it("maps planned actions to their score categories", () => {
    expect(scoreCategory("a11y")).toBe("Accessibility");
    expect(scoreCategory("performance")).toBe("Performance");
    expect(scoreCategory("injection")).toBe("Security");
    expect(scoreCategory("fuzz")).toBe("Robustness");
    expect(scoreCategory("extract")).toBeNull();
    expect(scoreCategory("export-suite")).toBeNull();
    expect(scoreCategory("something-new")).toBeNull();
  });
});

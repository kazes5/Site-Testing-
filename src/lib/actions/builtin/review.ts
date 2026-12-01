// review: gate action. Pauses the run until the user approves (and possibly edits) the AI test
// plan, validates it, and writes it to <runDir>/test-plan.json for export-suite.
import fs from "fs";
import path from "path";
import { z } from "zod";
import type { TestPlan } from "../../types";
import type { AiPlanData, ReviewData, ReviewInput } from "../results";
import type { ActionDefinition } from "../types";

const TestCaseSchema = z.object({
  id: z.string().min(1).max(200),
  description: z.string().max(2000),
  type: z.enum(["functional", "visual"]),
  steps: z.array(z.string().max(1000)).max(50),
  expectedResult: z.string().max(2000),
  priority: z.enum(["high", "medium", "low"]),
  included: z.boolean(),
});

export const TestPlanSchema = z.object({
  runId: z.string(),
  generatedAt: z.string(),
  pages: z.array(
    z.object({
      pageId: z.string().min(1),
      url: z.string(),
      components: z.array(z.object({ name: z.string(), description: z.string(), testCases: z.array(TestCaseSchema) })),
      error: z.string().optional(),
    })
  ),
});

export const ReviewInputSchema = z.object({ plan: TestPlanSchema });

/** Validates gate input; returns the plan or a list of readable errors. */
export function validateReviewInput(input: unknown): { plan: TestPlan } | { errors: string[] } {
  const parsed = ReviewInputSchema.safeParse(input);
  if (!parsed.success) {
    return { errors: parsed.error.issues.slice(0, 10).map((i) => `${i.path.join(".") || "input"}: ${i.message}`) };
  }
  const plan = parsed.data.plan as TestPlan;
  const ids = plan.pages.flatMap((p) => p.components.flatMap((c) => c.testCases.map((t) => t.id)));
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) return { errors: [`plan: test case id "${dup}" is used more than once`] };
  return { plan };
}

export function approvedCount(plan: TestPlan): number {
  return plan.pages.reduce((a, p) => a + p.components.reduce((b, c) => b + c.testCases.filter((t) => t.included).length, 0), 0);
}

const MAX_ATTEMPTS = 5;

export const reviewAction: ActionDefinition<Record<string, never>, ReviewData> = {
  id: "review",
  label: "Review AI test plan",
  description: "Pauses the run so you can edit, include or exclude the AI-suggested test cases, then continues with the approved plan.",
  category: "Suite",
  kind: "gate",
  risk: "passive",
  dependsOn: ["ai-plan"],
  defaultOptions: {},

  async run(ctx) {
    const suggested = ctx.artifact<AiPlanData>("ai-plan");
    // Invalid input does not fail the run: the gate logs why and waits for a corrected plan.
    for (let attempt = 1; ; attempt++) {
      const input = await ctx.waitForInput<ReviewInput | null>("Review the AI test plan");
      // An empty approval ("approve as suggested") keeps the ai-plan output unchanged.
      const candidate = input && typeof input === "object" && "plan" in input ? input : suggested ? { plan: suggested.plan } : input;
      const result = validateReviewInput(candidate);
      if ("plan" in result) {
        const plan = { ...result.plan, runId: ctx.runId };
        fs.writeFileSync(path.join(ctx.runDir, "test-plan.json"), JSON.stringify(plan, null, 2));
        const count = approvedCount(plan);
        ctx.log("info", `Test plan approved: ${count} test case(s) included`);
        return { plan, approvedCount: count };
      }
      ctx.log("error", `The submitted test plan is invalid: ${result.errors.join("; ")}`);
      if (attempt >= MAX_ATTEMPTS) throw new Error(`The submitted test plan is invalid: ${result.errors.join("; ")}`);
    }
  },

  summarize: (d) => {
    const total = d.plan.pages.reduce((a, p) => a + p.components.reduce((b, c) => b + c.testCases.length, 0), 0);
    return {
      metrics: [
        { label: "Approved test cases", value: d.approvedCount, tone: d.approvedCount ? "good" : "warn" },
        { label: "Excluded", value: total - d.approvedCount },
        { label: "Pages", value: d.plan.pages.filter((p) => p.components.some((c) => c.testCases.some((t) => t.included))).length },
      ],
    };
  },
};

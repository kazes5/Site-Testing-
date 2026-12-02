// The narrative: template wording for the main situations, and the optional AI-written
// version through an injected provider (never the network) with fallback to the template.
import { afterEach, describe, expect, it } from "vitest";
import type { AnalyzerProvider, LlmRequest } from "@/lib/analyzer";
import { buildReport } from "@/lib/report/build";
import { aiPrompt, buildNarrative, cleanAiText, NarrativeFacts, templateNarrative } from "@/lib/report/model/narrative";
import { action, finding, makeRunDir, ORIGIN, page, result, runState, sitemapOf } from "./reportBuildHelpers";

const base: NarrativeFacts = {
  host: "shop.example.com",
  date: "2026-12-01T10:00:00.000Z",
  runStatus: "completed",
  pages: 12,
  checks: ["Smoke", "Link checks"],
  failedChecks: [],
  tests: { passed: 20, failed: 3, skipped: 1 },
  findingCounts: { critical: 0, serious: 2, moderate: 1, minor: 4, info: 0 },
  topIssues: ["Some links lead nowhere", "Some pages show an error instead of their content", "Pages report errors in the background", "Fourth"],
  scores: [{ category: "Functional", score: 61 }],
  readOnlyForms: false,
  productionNotice: false,
};

function stub(reply: string | (() => Promise<string>)): AnalyzerProvider & { calls: LlmRequest[] } {
  const calls: LlmRequest[] = [];
  return {
    name: "anthropic",
    model: "stub-model",
    calls,
    complete: async (req) => {
      calls.push(req);
      return typeof reply === "string" ? reply : reply();
    },
  };
}

const AI_TEXT = "We reviewed twelve pages of your site. Most pages work well, but a few links lead nowhere and two pages show errors.\n\nFixing the broken links first will help visitors the most.";

describe("template narrative", () => {
  it("summarises pages, checks, tests, issues, top three and scores", () => {
    const text = templateNarrative(base);
    expect(text).toBe(
      [
        "On 1 December 2026 we checked 12 pages of shop.example.com with 2 automated checks (Smoke and Link checks).",
        "Of 24 automated tests, 20 passed, 3 failed and 1 could not be run. We found 7 issues: 2 serious, 1 moderate and 4 minor. The most important to address first: some links lead nowhere; some pages show an error instead of their content; pages report errors in the background. Scores: Functional 61/100.",
      ].join("\n\n")
    );
  });

  it("covers no findings, no tests, cancelled runs, failed checks, read-only forms and the production notice", () => {
    const clean = templateNarrative({ ...base, tests: { passed: 0, failed: 0, skipped: 0 }, findingCounts: { critical: 0, serious: 0, moderate: 0, minor: 0, info: 0 }, topIssues: [], scores: [] });
    expect(clean).toMatch(/The checks found no issues\.$/);
    expect(clean).not.toMatch(/automated test/);
    const single = templateNarrative({ ...base, pages: 1, checks: ["Smoke"], topIssues: ["Only one"] });
    expect(single).toMatch(/checked 1 page of .* with 1 automated check \(Smoke\)/);
    expect(single).toMatch(/The one to address first: only one\./);
    const rough = templateNarrative({ ...base, runStatus: "cancelled", failedChecks: ["Link checks"], readOnlyForms: true, productionNotice: true });
    expect(rough).toMatch(/cancelled before every check had finished/);
    expect(rough).toMatch(/Link checks could not be completed; its results are missing/);
    expect(rough).toMatch(/read-only mode: no form was actually submitted/);
    expect(rough).toMatch(/allowed to send data to the live site/);
    expect(templateNarrative({ ...base, pages: 0 })).toMatch(/no pages could be mapped/);
  });
});

describe("AI narrative", () => {
  it("uses the provider's text, labelled ai with the model", async () => {
    const p = stub(`\`\`\`\n## Summary\n**${AI_TEXT}**\n\`\`\``);
    const n = await buildNarrative(base, p);
    expect(n).toEqual({ text: AI_TEXT, source: "ai", model: "anthropic: stub-model" });
    expect(p.calls).toHaveLength(1);
    expect(p.calls[0].imageBase64.length).toBeGreaterThan(20); // the shared vision provider needs an image
    expect(p.calls[0].system).toMatch(/non-technical client/);
  });

  it("sends only plain facts: no rule ids, URLs or evidence", () => {
    const prompt = aiPrompt(base);
    expect(prompt).toContain("shop.example.com");
    expect(prompt).toContain("1 December 2026");
    expect(prompt).not.toMatch(/https?:\/\//);
    expect(prompt).not.toMatch(/\b(smoke|links|headers|form-validation):[a-z-]+/);
  });

  it("falls back to the template on errors, empty replies and timeouts", async () => {
    const errors: unknown[] = [];
    const failing = await buildNarrative(base, stub(() => Promise.reject(new Error("401"))), { onError: (e) => errors.push(e) });
    expect(failing.source).toBe("template");
    expect(errors).toHaveLength(1);
    expect((await buildNarrative(base, stub("   "))).source).toBe("template");
    const slow = await buildNarrative(base, stub(() => new Promise((r) => setTimeout(() => r(AI_TEXT), 500))), { timeoutMs: 20 });
    expect(slow).toEqual({ text: templateNarrative(base), source: "template" });
    expect((await buildNarrative(base, null)).source).toBe("template");
  });

  it("cleans markdown the model adds anyway", () => {
    expect(cleanAiText("# Title\n- one\n* two\n\n\n\n**bold** end  \n")).toBe("one\ntwo\n\nbold end");
    expect(cleanAiText("x".repeat(5000))).toHaveLength(2000);
  });
});

describe("buildReport narrative wiring", () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const k of ["ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "SE_REPORT_AI"]) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  const dir = () =>
    makeRunDir({
      state: runState([action("discover"), action("links")]),
      sitemap: sitemapOf([page("home", "/")]),
      results: {
        links: result("links", [
          finding("links", { ruleId: "links:broken", severity: "serious", title: `Broken internal link: ${ORIGIN}/gone`, description: "d", recommendation: "r", url: `${ORIGIN}/gone`, pageId: "home" }),
        ], { checkExternal: false, checked: 1, broken: 1, redirects: 0, links: [] }),
      },
    });

  it("passes the facts of the run to an injected provider", async () => {
    const p = stub(AI_TEXT);
    const m = await buildReport(dir(), { narrativeProvider: p });
    expect(m.summary.narrative).toMatchObject({ source: "ai", model: "anthropic: stub-model", text: AI_TEXT });
    expect(p.calls[0].text).toContain("Some links lead nowhere");
    expect(p.calls[0].text).not.toContain("/gone");
  });

  it("uses the template when no key is set, or when SE_REPORT_AI=off even with a key (no network)", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    expect((await buildReport(dir())).summary.narrative.source).toBe("template");
    process.env.ANTHROPIC_API_KEY = "sk-test-not-a-real-key";
    process.env.SE_REPORT_AI = "off";
    const m = await buildReport(dir());
    expect(m.summary.narrative.source).toBe("template");
    expect(m.summary.narrative.text).toMatch(/some links lead nowhere/);
  });
});

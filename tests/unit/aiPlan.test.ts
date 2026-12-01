// ai-plan (LLM stubbed — no network), review gate, and the AI cases flowing through
// export-suite and run-suite.
import fs from "fs";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AnalyzerProvider, buildTestPlan, DEFAULT_ANTHROPIC_MODEL, llmUnavailableReason, parsePagePlan, resolveProvider } from "@/lib/analyzer";
import { ActionRegistry } from "@/lib/actions/registry";
import { createAiPlanAction } from "@/lib/actions/builtin/ai-plan";
import { discoverAction } from "@/lib/actions/builtin/discover";
import { exportSuiteAction } from "@/lib/actions/builtin/export-suite";
import { reviewAction, validateReviewInput } from "@/lib/actions/builtin/review";
import { runSuiteAction } from "@/lib/actions/builtin/run-suite";
import type { AiPlanData, ReviewData, RunSuiteData, SuiteData } from "@/lib/actions/results";
import { RunManager } from "@/lib/runs/runManager";
import { DangerousActionGuard } from "@/lib/safety/guard";
import { dummyValue, planToTests } from "@/lib/suite/aiCases";
import type { PageRecord, Sitemap, TestPlan } from "@/lib/types";
import { startFixtureSite, FixtureSite } from "../fixtures/site";
import { useTempDataDir, waitFor } from "./helpers";

const reply = (components: unknown) => JSON.stringify({ components });

/** Stub provider: canned JSON per page, one page fails, prompts are recorded. */
function stubProvider(prompts: string[]): AnalyzerProvider {
  return {
    name: "anthropic",
    model: "stub-model",
    async complete(req) {
      prompts.push(req.text);
      expect(req.imageBase64.length).toBeGreaterThan(100); // the screenshot is sent
      if (req.text.includes("/qa/console")) throw new Error("LLM exploded");
      return "```json\n" +
        reply([
          {
            name: "Navigation bar",
            description: "Top links",
            testCases: [
              { description: "Broken links page opens", type: "functional", steps: ["Click 'Broken links'", "Look at the page"], expectedResult: "It opens", priority: "high" },
              { description: "Navigation looks right", type: "visual", steps: [], expectedResult: "Matches", priority: "medium" },
              { description: "Delete the account", type: "functional", steps: ["Click 'Delete account'"], expectedResult: "Gone", priority: "low" },
            ],
          },
        ]) +
        "\n```";
    },
  };
}

describe("analyzer (provider injected)", () => {
  it("picks Anthropic first, OpenRouter as a fallback, and explains when neither key is set", () => {
    expect(resolveProvider({})).toBeNull();
    expect(llmUnavailableReason({})).toMatch(/ANTHROPIC_API_KEY.*OPENROUTER_API_KEY/);
    expect(resolveProvider({ ANTHROPIC_API_KEY: "x", OPENROUTER_API_KEY: "y" })).toMatchObject({ name: "anthropic", model: DEFAULT_ANTHROPIC_MODEL });
    expect(resolveProvider({ ANTHROPIC_API_KEY: "x", ANTHROPIC_MODEL: "claude-opus-5-5" })?.model).toBe("claude-opus-5-5");
    expect(resolveProvider({ OPENROUTER_API_KEY: "y" })?.name).toBe("openrouter");
    expect(DEFAULT_ANTHROPIC_MODEL).toBe("claude-sonnet-5-5");
  });

  it("ai-plan is unavailable without a key", () => {
    const saved = { a: process.env.ANTHROPIC_API_KEY, o: process.env.OPENROUTER_API_KEY };
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    try {
      expect(createAiPlanAction().isAvailable!()).toEqual({ available: false, reason: expect.stringMatching(/ANTHROPIC_API_KEY/) });
      process.env.OPENROUTER_API_KEY = "test";
      expect(createAiPlanAction().isAvailable!()).toEqual({ available: true });
    } finally {
      if (saved.a === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = saved.a;
      if (saved.o === undefined) delete process.env.OPENROUTER_API_KEY;
      else process.env.OPENROUTER_API_KEY = saved.o;
    }
  });

  it("parses replies (fences, missing fields) and records per-page failures instead of throwing", async () => {
    const plan = parsePagePlan({ id: "home", url: "https://x.test/" }, "```json\n" + reply([{ name: "Hero", testCases: [{ description: "d", type: "weird", steps: ["a"] }] }]) + "\n```");
    expect(plan.components[0].testCases[0]).toMatchObject({ id: "home-tc-1", type: "functional", priority: "medium", included: true, expectedResult: "" });
    expect(() => parsePagePlan({ id: "x", url: "u" }, "Sorry, I can't")).toThrow(/non-JSON/);

    const dir = useTempDataDir();
    const shot = path.join(dir, "s.png");
    fs.writeFileSync(shot, Buffer.alloc(200, 1));
    const page = (id: string, url: string): PageRecord => ({ id, url, title: id, status: 200, screenshotPath: shot, depth: 0, elements: [], links: [] });
    const sitemap: Sitemap = { runId: "run-x", seedUrl: "https://x.test/", crawledAt: "", pages: [page("ok", "https://x.test/"), page("bad", "https://x.test/qa/console")] };
    const result = await buildTestPlan(sitemap, { provider: stubProvider([]) });
    expect(result.pages.map((p) => [p.pageId, p.components.length, p.error ?? null])).toEqual([
      ["ok", 1, null],
      ["bad", 0, "LLM exploded"],
    ]);
  });
});

describe("AI cases → steps (v1 heuristics)", () => {
  const sitemap: Sitemap = {
    runId: "r",
    seedUrl: "https://x.test/",
    crawledAt: "",
    pages: [
      {
        id: "signup",
        url: "https://x.test/signup",
        title: "Signup",
        status: 200,
        screenshotPath: "/abs/signup.png",
        screenshotFile: "screenshots/signup.png",
        depth: 0,
        links: [],
        elements: [
          { kind: "button", text: "Create account", locator: 'role=button[name="Create account"]' },
          { kind: "input", text: "Email", locator: '[name="email"]', inputType: "email" },
        ],
      },
    ],
  };
  const plan = (cases: Partial<TestPlan["pages"][0]["components"][0]["testCases"][0]>[]): TestPlan => ({
    runId: "r",
    generatedAt: "",
    pages: [
      {
        pageId: "signup",
        url: "https://x.test/signup",
        components: [
          {
            name: "Signup form",
            description: "",
            testCases: cases.map((c, i) => ({ id: `signup-tc-${i + 1}`, description: `case ${i + 1}`, type: "functional" as const, steps: [], expectedResult: "ok", priority: "high" as const, included: true, ...c })),
          },
        ],
      },
    ],
  });

  it("matches crawl locators, falls back to label/text locators and fills dummy values", () => {
    const out = planToTests(
      plan([
        { steps: ["Fill 'Email' with a valid address", "Click 'Create account'", "Fill \"Nickname\" with \"bob\"", "Click 'Learn more'", "Verify the banner"] },
        { type: "visual", steps: [] },
        { included: false, steps: ["Click 'Create account'"] },
        { steps: ["Click 'Sign out'"] },
      ]),
      sitemap,
      { runDir: "/runs/r", guard: new DangerousActionGuard() }
    );
    expect(out.tests.map((t) => t.id)).toEqual(["signup-tc-1", "signup-tc-2"]);
    expect(out.tests[0].steps).toEqual([
      { op: "goto", url: "https://x.test/signup" },
      { op: "expectStatus", max: 399 },
      { op: "fill", locator: '[name="email"]', value: "qa@example.com" },
      { op: "click", locator: 'role=button[name="Create account"]' },
      { op: "fill", locator: 'internal:label="Nickname"i', value: "bob" },
      { op: "click", locator: ':is(a, button, [role=button], [role=link], input[type=submit], input[type=button]):has-text("Learn more")' },
    ]);
    expect(out.tests[0].description).toContain("Not automated (check manually): Verify the banner");
    expect(out.tests[0]).toMatchObject({ actionId: "ai-plan", tags: ["ai-plan", "functional", "high"], pageId: "signup" });
    expect(out.tests[1].steps.at(-1)).toEqual({ op: "screenshot", name: "signup" });
    expect(out.baselines).toEqual({ signup: path.join("/runs/r", "screenshots/signup.png") });
    expect(out.skipped).toEqual([{ id: "signup-tc-4", reason: expect.stringMatching(/dangerous-action list \(logout\)/) }]);
    expect(dummyValue("Password")).toBe("Example-Passw0rd!");
    expect(dummyValue("Phone number")).toBe("5550100");
  });
});

describe("review input validation", () => {
  it("accepts a valid plan and explains what is wrong with an invalid one", () => {
    const plan: TestPlan = { runId: "r", generatedAt: "now", pages: [{ pageId: "p", url: "u", components: [{ name: "c", description: "", testCases: [{ id: "a", description: "d", type: "visual", steps: [], expectedResult: "", priority: "low", included: true }] }] }] };
    expect(validateReviewInput({ plan })).toEqual({ plan });
    const bad = validateReviewInput({ plan: { ...plan, pages: [{ pageId: "p", url: "u", components: [{ name: "c", description: "", testCases: [{ id: "a", type: "nope" }] }] }] } });
    expect("errors" in bad && bad.errors.join(" ")).toMatch(/pages\.0\.components\.0\.testCases\.0\.type/);
    const dup = { ...plan, pages: [plan.pages[0], { ...plan.pages[0], pageId: "q" }] };
    expect(validateReviewInput({ plan: dup })).toEqual({ errors: ['plan: test case id "a" is used more than once'] });
    expect("errors" in validateReviewInput(null)).toBe(true);
  });
});

describe("discover → ai-plan → review gate → export-suite → run-suite", () => {
  let site: FixtureSite;
  let runDir = "";
  const prompts: string[] = [];
  let manager: RunManager;
  let runId = "";

  beforeAll(async () => {
    site = await startFixtureSite();
    useTempDataDir();
    const registry = new ActionRegistry();
    for (const def of [discoverAction, createAiPlanAction({ provider: () => stubProvider(prompts), isAvailable: () => ({ available: true }) }), reviewAction, exportSuiteAction, runSuiteAction]) {
      registry.register(def);
    }
    manager = new RunManager({ registry });
    runId = manager.createRun({
      url: `${site.url}qa/`,
      actions: [{ id: "discover", options: { useSitemap: false } }, { id: "run-suite" }, { id: "review" }],
      settings: { maxPages: 3, maxDepth: 1 },
      attestation: true,
    }).runId;
    runDir = path.join(process.env.SE_DATA_DIR!, "runs", runId);
  }, 30_000);

  afterAll(() => site?.close());

  const awaiting = () => manager.eventLog(runId).readSince(0).filter((e) => e.type === "awaiting_input").length;
  const result = <T,>(id: string) => JSON.parse(fs.readFileSync(path.join(runDir, "actions", id, "result.json"), "utf-8")).data as T;

  it("pauses at the review gate after the AI plan, rejects an invalid plan and continues with the approved one", async () => {
    await waitFor(() => awaiting() >= 1, 90_000);
    expect(manager.getRun(runId)!.actions.map((a) => [a.id, a.status])).toEqual([
      ["discover", "succeeded"],
      ["ai-plan", "succeeded"],
      ["review", "awaiting_input"],
      ["export-suite", "pending"],
      ["run-suite", "pending"],
    ]);
    const ai = result<AiPlanData>("ai-plan");
    expect(ai).toMatchObject({ provider: "anthropic", model: "stub-model" });
    expect(ai.plan.pages).toHaveLength(3);
    expect(ai.plan.pages.find((p) => p.url.endsWith("/qa/console"))!.error).toBe("LLM exploded");
    expect(prompts[0]).toContain("Interactive elements found");

    expect(manager.submitInput(runId, "review", { plan: { pages: "nope" } })).toBe(true);
    await waitFor(() => awaiting() >= 2, 10_000);
    expect(manager.eventLog(runId).readSince(0).some((e) => e.type === "log" && e.level === "error" && /test plan is invalid/.test(e.message))).toBe(true);

    // Approve with one case excluded.
    const edited: TestPlan = JSON.parse(JSON.stringify(ai.plan));
    edited.pages[0].components[0].testCases[0].included = false;
    expect(manager.submitInput(runId, "review", { plan: edited })).toBe(true);
    await manager.idle();

    const state = manager.getRun(runId)!;
    expect(state.actions.map((a) => [a.id, a.status, a.error ?? null])).toEqual([
      ["discover", "succeeded", null],
      ["ai-plan", "succeeded", null],
      ["review", "succeeded", null],
      ["export-suite", "succeeded", null],
      ["run-suite", "succeeded", null],
    ]);
    const review = result<ReviewData>("review");
    expect(review.approvedCount).toBe(5); // 2 pages × 3 cases, minus one excluded
    expect(JSON.parse(fs.readFileSync(path.join(runDir, "test-plan.json"), "utf-8")).pages[0].components[0].testCases[0].included).toBe(false);
  }, 180_000);

  it("exports the approved cases (dangerous ones skipped, visual baselines promoted) and they pass in Playwright", () => {
    const suite = result<SuiteData>("export-suite");
    expect(suite.sources).toEqual({ "ai-plan": 3 }); // 5 approved − 2 "Delete account" cases
    const shots = fs.readdirSync(path.join(runDir, "suite", "__screenshots__", "tests", "ai-plan"), { recursive: true }) as string[];
    expect(shots.filter((s) => s.endsWith(".png"))).toHaveLength(2);
    const run = result<RunSuiteData>("run-suite");
    expect(run.records.map((r) => [r.title, r.status, r.error ?? null])).toEqual(
      expect.arrayContaining([
        ["Navigation looks right", "passed", null],
        ["Broken links page opens", "passed", null],
      ])
    );
    expect(run.stats).toMatchObject({ passed: 3, failed: 0 });
    expect(site.dangerousHits.filter((h) => h.startsWith("POST"))).toEqual([]);
  });
});

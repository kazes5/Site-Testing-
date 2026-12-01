import { describe, expect, it } from "vitest";
import type { SmokePage } from "@/lib/actions/results";
import type { FindingInput } from "@/lib/actions/types";
import { emitFindings, mixedContent, recordFromObservation, smokeSteps, smokeTestId } from "@/lib/actions/builtin/smoke";
import { StepTracker } from "@/lib/suite/runtime/stepRuntime";

const page = (id: string, extra: Partial<SmokePage> = {}): SmokePage => ({
  pageId: id,
  url: `https://site.test/${id}`,
  status: 200,
  consoleErrors: [],
  pageErrors: [],
  failedRequests: [],
  mixedContent: [],
  passed: true,
  ...extra,
});

function tracker(extra: Partial<StepTracker>): StepTracker {
  return Object.assign(new StepTracker(), { status: 200, ...extra });
}

describe("smoke", () => {
  it("groups repeated problems into one finding with occurrences", () => {
    const logo = { url: "https://site.test/logo.png", status: 404, resourceType: "image" };
    const pages = [
      page("a", { consoleErrors: ["boom", "Failed to load resource: the server responded with a status of 404 (Not Found)"], failedRequests: [logo] }),
      page("b", { consoleErrors: ["boom"], failedRequests: [logo], pageErrors: ["kaboom"] }),
      page("c", { status: 500 }),
      page("d", { status: 404 }),
      page("e", { mixedContent: ["http://cdn.test/x.js"] }),
    ];
    const findings: FindingInput[] = [];
    emitFindings(pages, (f) => findings.push(f));
    const by = (rule: string) => findings.filter((f) => f.ruleId === rule);

    expect(by("smoke:http-error").map((f) => [f.title, f.severity])).toEqual([
      ["HTTP 500 on /c", "serious"],
      ["HTTP 404 on /d", "serious"],
    ]);
    expect(by("smoke:http-error")[1].recommendation).toMatch(/Restore the page|redirect/);
    // "Failed to load resource" console noise is left to failed-resource / http-error.
    expect(by("smoke:console-error")).toEqual([expect.objectContaining({ severity: "moderate", occurrences: 2, evidence: { snippet: "boom" }, pageId: "a" })]);
    expect(by("smoke:page-error")).toEqual([expect.objectContaining({ severity: "serious", evidence: { snippet: "kaboom" } })]);
    expect(by("smoke:page-error")[0].occurrences).toBeUndefined();
    expect(by("smoke:failed-resource")).toEqual([
      expect.objectContaining({ severity: "moderate", occurrences: 2, title: "Failed image: /logo.png", url: "https://site.test/a" }),
    ]);
    expect(by("smoke:mixed-content")).toEqual([expect.objectContaining({ severity: "moderate", pageId: "e" })]);
    for (const f of findings) expect(f.recommendation.length).toBeGreaterThan(20);
    expect(new Set(findings.map((f) => f.id)).size).toBe(findings.length);
  });

  it("detects mixed content only on https pages", () => {
    expect(mixedContent("https://site.test/", [{ url: "http://cdn.test/a.js" }, { url: "https://cdn.test/b.js" }, { url: "http://cdn.test/a.js" }])).toEqual([
      "http://cdn.test/a.js",
    ]);
    expect(mixedContent("http://site.test/", [{ url: "http://cdn.test/a.js" }])).toEqual([]);
  });

  it("derives the test record from what the crawl observed, like the compiled test would", () => {
    const url = "https://site.test/console";
    const test = { id: smokeTestId(url), actionId: "smoke", title: "t", pageId: "console", pageUrl: url, tags: ["smoke"], steps: smokeSteps(url) };
    expect(test.id).toMatch(/^smoke-[0-9a-f]{10}$/);
    expect(smokeTestId(url)).toBe(test.id); // stable across runs

    const ok = recordFromObservation(test, tracker({}));
    expect(ok.status).toBe("passed");
    expect(ok.steps.map((s) => s.title)).toEqual([
      "Open /console",
      "Page responds with HTTP status ≤ 399",
      "No console errors or uncaught exceptions",
      "No failed or 4xx/5xx sub-resource requests",
    ]);

    const bad = recordFromObservation(test, tracker({ consoleErrors: ["boom"], pageErrors: ["kaboom"] }), "screenshots/console.png");
    expect(bad.steps.map((s) => s.status)).toEqual(["passed", "passed", "failed", "skipped"]);
    expect(bad.error).toBe('2 console error(s): "Uncaught: kaboom"; "boom"');
    expect(bad.screenshot).toBe("screenshots/console.png");

    const server = recordFromObservation(test, tracker({ status: 503, consoleErrors: ["x"] }));
    expect(server.steps.map((s) => s.status)).toEqual(["passed", "failed", "skipped", "skipped"]);
    expect(server.error).toBe("Main document returned HTTP 503 (expected ≤ 399)");

    const secret = recordFromObservation(test, tracker({ consoleErrors: ["failed https://site.test/a?token=abc"] }));
    expect(secret.error).not.toContain("abc");
  });
});

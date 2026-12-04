// The rule catalog covers every rule id the actions can emit, with complete, client-safe text.
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import type { SmokePage } from "@/lib/actions/results";
import type { FindingInput } from "@/lib/actions/types";
import { emitFindings } from "@/lib/actions/builtin/smoke";
import { evaluatePage } from "@/lib/checks/headers";
import { RULES, ruleInfo } from "@/lib/report/rules";

const SOURCE_DIRS = ["src/lib/actions", "src/lib/checks", "src/lib/forms", "src/lib/suite"];
const PREFIXES = ["smoke", "links", "form-validation", "headers", "ai-plan", "review", "export-suite", "run-suite", "discover", "extract", "flows", "flow-tests", "negative-paths", "fuzz", "a11y", "performance", "responsive", "visual", "auth-checks", "idor", "injection", "rate-limits"];

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? sourceFiles(p) : /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

/** Every "<action>:<rule>" string literal in the action sources. */
function literalRuleIds(): string[] {
  const re = new RegExp(`["'\`]((?:${PREFIXES.join("|")}):[a-z0-9-]+)["'\`]`, "g");
  const ids = new Set<string>();
  for (const dir of SOURCE_DIRS) {
    // actions/types.ts is the contract; its comments use example ids (smoke:http-5xx).
    for (const file of sourceFiles(path.resolve(dir)).filter((f) => !f.endsWith(path.join("actions", "types.ts")))) {
      for (const m of fs.readFileSync(file, "utf-8").matchAll(re)) ids.add(m[1]);
    }
  }
  return Array.from(ids);
}

/** Rule ids built from templates (smoke:${rule}) found by running the emitters on bad data. */
function emittedRuleIds(): string[] {
  const ids = new Set<string>();
  const bad: SmokePage = {
    pageId: "p",
    url: "https://x.example/p",
    status: 500,
    consoleErrors: ["boom"],
    pageErrors: ["kaboom"],
    failedRequests: [{ url: "https://x.example/a.png", status: 404, resourceType: "image" }],
    mixedContent: ["http://x.example/a.js"],
    passed: false,
  };
  emitFindings([bad], (f: FindingInput) => ids.add(f.ruleId));
  const page = (https: boolean, csp: string | null) => ({
    pageId: "p",
    url: "https://x.example/",
    https,
    headers: { "content-security-policy": csp },
    cookies: [{ name: "sid", secure: false, httpOnly: false, sameSite: null }],
  });
  for (const v of [...evaluatePage(page(true, null)), ...evaluatePage(page(false, "script-src *"))]) ids.add(v.ruleId);
  return Array.from(ids);
}

describe("rule catalog", () => {
  it("has an entry for every rule id the actions emit", () => {
    const ids = Array.from(new Set([...literalRuleIds(), ...emittedRuleIds()])).filter((id) => !/^(smoke|links|headers):$/.test(id));
    expect(ids.length).toBeGreaterThanOrEqual(22);
    expect(ids.filter((id) => !RULES[id])).toEqual([]);
    // smoke's templated rules are all there
    for (const r of ["http-error", "console-error", "page-error", "failed-resource", "mixed-content"]) expect(RULES[`smoke:${r}`]).toBeDefined();
  });

  it("every entry is complete, keyed by its id and free of technical identifiers in client text", () => {
    for (const [key, r] of Object.entries(RULES)) {
      expect(r.id).toBe(key);
      for (const field of ["title", "plainTitle", "whatItMeans", "whyItMatters", "impact", "recommendation"] as const) {
        expect(r[field].trim().length, `${key}.${field}`).toBeGreaterThan(5);
      }
      for (const field of ["plainTitle", "whatItMeans", "whyItMatters", "impact"] as const) {
        const text = r[field];
        expect(text, `${key}.${field}`).not.toMatch(/\b[a-z-]+:[a-z][a-z0-9-]+\b/); // no rule ids
        expect(text, `${key}.${field}`).not.toMatch(/role=|\[name=|#[a-z][\w-]*\b|<\/?[a-z]/i); // no locators or markup
        expect(text, `${key}.${field}`).not.toMatch(/\b(critical|urgent|immediately|catastrophic|severe)\b/i); // calm wording
      }
      expect(r.plainTitle).not.toBe(r.title);
      if (r.helpUrl) expect(r.helpUrl).toMatch(/^https:\/\//);
      if (r.defaultSeverity) expect(["critical", "serious", "moderate", "minor", "info"]).toContain(r.defaultSeverity);
    }
  });

  it("default severities match what the actions emit", () => {
    expect(RULES["links:broken"].defaultSeverity).toBe("serious");
    expect(RULES["headers:missing-csp"].defaultSeverity).toBe("moderate");
    expect(RULES["form-validation:required-not-enforced"].defaultSeverity).toBe("serious");
  });

  it("falls back to a readable entry for unknown ids", () => {
    expect(ruleInfo("a11y:landmark-one-main")).toMatchObject({ id: "a11y:landmark-one-main", title: "Landmark one main", plainTitle: "Landmark one main", recommendation: "" });
    expect(ruleInfo("links:broken")).toBe(RULES["links:broken"]);
  });
});

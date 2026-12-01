// Approved AI test cases (human-readable steps) → step-format tests. A port of the v1
// heuristics in src/lib/testGenerator.ts: "Click 'X'" and "Fill 'X'" steps are matched against
// the locators the crawl recorded for that page; visual cases end with a screenshot step whose
// baseline is the crawl screenshot.
import path from "path";
import type { DangerousActionGuard } from "../safety/guard";
import type { GeneratedTest, Step } from "../steps/types";
import type { ElementRecord, PageRecord, Sitemap, TestCase, TestPlan } from "../types";

export interface AiConversion {
  tests: GeneratedTest[];
  skipped: { id: string; reason: string }[];
  baselines: Record<string, string>; // screenshot name → absolute image path
}

function quoted(step: string): string[] {
  return Array.from(step.matchAll(/'([^']+)'|"([^"]+)"|“([^”]+)”/g)).map((m) => (m[1] ?? m[2] ?? m[3]).trim());
}

const norm = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

function findElement(elements: ElementRecord[], label: string, kinds: ElementRecord["kind"][]): ElementRecord | undefined {
  const want = norm(label);
  const pool = elements.filter((e) => kinds.includes(e.kind));
  return pool.find((e) => norm(e.text) === want) ?? pool.find((e) => norm(e.text).includes(want) && want.length >= 3);
}

const cssString = (s: string) => JSON.stringify(s); // valid CSS / selector-engine string literal

export function clickLocator(label: string, elements: ElementRecord[]): string {
  const el = findElement(elements, label, ["button", "link"]);
  if (el) return el.locator;
  return `:is(a, button, [role=button], [role=link], input[type=submit], input[type=button]):has-text(${cssString(label)})`;
}

export function fieldLocator(label: string, elements: ElementRecord[]): string {
  const el = findElement(elements, label, ["input", "select"]);
  if (el) return el.locator;
  return `internal:label=${cssString(label)}i`; // what page.getByLabel(label) resolves to
}

/** Dummy values only (example.com addresses, never real data). */
export function dummyValue(label: string): string {
  const l = label.toLowerCase();
  if (/e-?mail/.test(l)) return "qa@example.com";
  if (/pass(word)?|pwd/.test(l)) return "Example-Passw0rd!";
  if (/phone|tel|mobile/.test(l)) return "5550100";
  if (/zip|postal|post ?code/.test(l)) return "12345";
  if (/\b(age|qty|quantity|amount|number|count)\b/.test(l)) return "30";
  if (/url|website|link/.test(l)) return "https://example.com";
  if (/name/.test(l)) return "Test User";
  if (/search|query/.test(l)) return "test";
  return "test value";
}

function translate(step: string, elements: ElementRecord[]): Step | null {
  const lower = step.trim().toLowerCase();
  const q = quoted(step);
  if (/^(click|tap|press|select the|open)\b/.test(lower) && q[0]) return { op: "click", locator: clickLocator(q[0], elements) };
  if (/^(fill|enter|type|input)\b/.test(lower) && q[0]) {
    return { op: "fill", locator: fieldLocator(q[0], elements), value: q[1] ?? dummyValue(q[0]) };
  }
  if (/^(check|tick)\b/.test(lower) && q[0]) return { op: "check", locator: fieldLocator(q[0], elements) };
  return null;
}

/** The screenshot of a crawled page, preferring the run-relative file. */
function screenshotOf(page: PageRecord, runDir?: string): string | undefined {
  if (runDir && page.screenshotFile) return path.join(runDir, page.screenshotFile);
  return page.screenshotPath || undefined;
}

export function testFromCase(
  tc: TestCase,
  ctx: { pageId: string; url: string; component: string; elements: ElementRecord[]; guard?: DangerousActionGuard }
): { test?: GeneratedTest; reason?: string } {
  const steps: Step[] = [{ op: "goto", url: ctx.url }, { op: "expectStatus", max: 399 }];
  const manual: string[] = [];
  for (const human of tc.steps) {
    const step = translate(human, ctx.elements);
    if (!step) {
      manual.push(human);
      continue;
    }
    if (step.op === "click" && ctx.guard) {
      const label = quoted(human)[0] ?? null;
      const verdict = ctx.guard.check({ label, locator: step.locator });
      if (verdict.dangerous) return { reason: `step "${human}" matches the dangerous-action list (${verdict.matched})` };
    }
    steps.push(step);
  }
  if (tc.type === "visual") steps.push({ op: "screenshot", name: ctx.pageId });
  const notes = [`${ctx.component}. Expected: ${tc.expectedResult}`];
  if (manual.length) notes.push(`Not automated (check manually): ${manual.join(" / ")}`);
  return {
    test: {
      id: tc.id,
      actionId: "ai-plan",
      title: tc.description || tc.id,
      description: notes.join("\n"),
      pageId: ctx.pageId,
      pageUrl: ctx.url,
      tags: ["ai-plan", tc.type, tc.priority],
      steps,
    },
  };
}

export function planToTests(plan: TestPlan, sitemap: Sitemap | null, opts: { runDir?: string; guard?: DangerousActionGuard } = {}): AiConversion {
  const pages = new Map((sitemap?.pages ?? []).map((p) => [p.id, p]));
  const out: AiConversion = { tests: [], skipped: [], baselines: {} };
  for (const pp of plan.pages) {
    const page = pages.get(pp.pageId);
    const url = page?.url ?? pp.url;
    for (const component of pp.components) {
      for (const tc of component.testCases) {
        if (!tc.included) continue;
        const { test, reason } = testFromCase(tc, { pageId: pp.pageId, url, component: component.name, elements: page?.elements ?? [], guard: opts.guard });
        if (!test) {
          out.skipped.push({ id: tc.id, reason: reason ?? "could not be converted" });
          continue;
        }
        out.tests.push(test);
        if (tc.type === "visual" && page) {
          const shot = screenshotOf(page, opts.runDir);
          if (shot) out.baselines[pp.pageId] = shot;
        }
      }
    }
  }
  return out;
}

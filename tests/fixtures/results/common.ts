// Helpers shared by the sample result modules. The samples model a run against the fixture
// site's /qa/ section (tests/fixtures/site.ts), plus a few extra cases (a weak header, an AI
// analysis error) so every UI state has data.
import type { ActionSummary, Finding, FindingInput, Severity } from "../../../src/lib/actions/types";
import type { ActionResultResponse as ActionResult } from "../../../src/lib/actions/results";

export const SAMPLE_RUN_ID = "run-1764581400000-a1b2c3";
export const SAMPLE_ORIGIN = "http://127.0.0.1:4173";

export const u = (path: string) => `${SAMPLE_ORIGIN}${path}`;

/** The mapped pages (ids follow the crawler's slugify rules). */
export const SAMPLE_PAGES = {
  qa: u("/qa/"),
  "qa-broken-links": u("/qa/broken-links"),
  "qa-console": u("/qa/console"),
  "qa-signup": u("/qa/signup"),
  "qa-signup-js": u("/qa/signup-js"),
  "qa-signup-novalidate": u("/qa/signup-novalidate"),
  "qa-account": u("/qa/account"),
  "qa-secure-headers": u("/qa/secure-headers"),
  "qa-target": u("/qa/target"),
  "qa-server-error": u("/qa/server-error"),
  "qa-missing": u("/qa/missing"),
} as const;

export type SamplePageId = keyof typeof SAMPLE_PAGES;

/** Deterministic 16-hex-char id (FNV-1a), standing in for the server's sha1-based ids. */
export function fakeId(...parts: string[]): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (const ch of parts.join("|")) {
    const c = ch.charCodeAt(0);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x811c9dc5) >>> 0;
  }
  return (h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0")).slice(0, 16);
}

/** Like ctx.finding(): adds the stable id and the action id. */
export function finding(actionId: string, f: FindingInput): Finding {
  return { id: f.id ?? fakeId(actionId, f.ruleId, f.url ?? "", f.locator ?? ""), actionId, ...f };
}

/** Like RunManager's summary: findingCounts are always derived from the findings. */
export function result<T>(
  actionId: string,
  findings: Finding[],
  data: T,
  summary: Partial<Omit<ActionSummary, "findingCounts">> = {}
): ActionResult<T> {
  const findingCounts: Record<Severity, number> = { critical: 0, serious: 0, moderate: 0, minor: 0, info: 0 };
  for (const f of findings) findingCounts[f.severity]++;
  return { actionId, summary: { metrics: [], ...summary, findingCounts }, findings, data };
}

export function testCounts(records: { status: "passed" | "failed" | "skipped" }[]) {
  return {
    passed: records.filter((r) => r.status === "passed").length,
    failed: records.filter((r) => r.status === "failed").length,
    skipped: records.filter((r) => r.status === "skipped").length,
  };
}

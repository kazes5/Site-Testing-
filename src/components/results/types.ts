// Shared shapes for the result views.
import type { Finding, Severity } from "@/lib/actions/types";
import { SEVERITIES } from "@/lib/actions/types";
import type { ActionResultResponse } from "@/lib/actions/results";
import type { TestRecord } from "@/lib/steps/types";

/**
 * The body of GET /api/runs/<id>/actions/<actionId>. Kept as an alias of the shared contract
 * type (`ActionResultResponse<T>` in src/lib/actions/results.ts) so existing imports keep working.
 */
export type ActionResult<T = unknown> = ActionResultResponse<T>;

/** critical → info, the display order everywhere. */
export const SEVERITY_ORDER: Severity[] = SEVERITIES;

export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: "Critical",
  serious: "Serious",
  moderate: "Moderate",
  minor: "Minor",
  info: "Info",
};

export function severityRank(s: Severity): number {
  const i = SEVERITY_ORDER.indexOf(s);
  return i < 0 ? SEVERITY_ORDER.length : i;
}

export function countBySeverity(findings: Finding[]): Record<Severity, number> {
  const out = Object.fromEntries(SEVERITY_ORDER.map((s) => [s, 0])) as Record<Severity, number>;
  for (const f of findings) out[f.severity] = (out[f.severity] ?? 0) + 1;
  return out;
}

/** One list of test records shown in the Tests view, labelled by where they came from. */
export interface TestSource {
  actionId: string;
  label: string;
  records: TestRecord[];
}

/** "/qa/signup?x=1" from a full URL; the input unchanged when it is not a URL. */
export function pathOf(url: string | undefined | null): string {
  if (!url) return "";
  try {
    const u = new URL(url);
    return u.pathname + u.search + u.hash;
  } catch {
    return url;
  }
}

/** Short label for a page: its path when we know the URL, else the page id. */
export function pageLabel(pageId: string | undefined, url: string | undefined, pageUrls?: Record<string, string>): string {
  const u = url ?? (pageId ? pageUrls?.[pageId] : undefined);
  if (u) return pathOf(u) || u;
  return pageId ?? "Site-wide";
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  return `${Math.floor(s / 60)}m ${String(Math.round(s % 60)).padStart(2, "0")}s`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

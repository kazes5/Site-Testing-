// Which pages a finding affects. Actions group repeated problems into one finding with
// `occurrences`, and only name the first page in `pageId`; the result data says which pages
// the rest are. Used for "pages affected" (top-issue ranking) and the per-page appendix.
import type { HeadersData, LinksData, SmokeData } from "../../actions/results";
import type { Finding } from "../../actions/types";
import { evaluatePage } from "../../checks/headers";
import { redactUrl } from "../../safety/redact";
import type { RunInputs } from "./load";

export interface FindingPages {
  /** Real page ids (from the sitemap) the finding affects. */
  pageIds: string[];
  /** Number of pages affected (≥ pageIds.length when the data can't name every page; ≥ 1). */
  count: number;
}

type Resolver = (f: Finding) => string[] | null;

function smokeResolver(data: SmokeData | null): Resolver {
  const pages = Array.isArray(data?.pages) ? data!.pages : [];
  return (f) => {
    const snippet = typeof f.evidence?.snippet === "string" ? f.evidence.snippet : "";
    const rule = f.ruleId.split(":")[1];
    let hit: typeof pages = [];
    if (rule === "console-error") hit = pages.filter((p) => (p.consoleErrors ?? []).includes(snippet));
    else if (rule === "page-error") hit = pages.filter((p) => (p.pageErrors ?? []).includes(snippet));
    else if (rule === "mixed-content") hit = pages.filter((p) => (p.mixedContent ?? []).includes(snippet));
    else if (rule === "failed-resource") hit = pages.filter((p) => (p.failedRequests ?? []).some((r) => r.url && snippet.endsWith(` ${r.url}`)));
    else return null;
    return hit.length ? hit.map((p) => p.pageId) : null;
  };
}

function linksResolver(data: LinksData | null): Resolver {
  const byUrl = new Map<string, string[]>();
  for (const l of Array.isArray(data?.links) ? data!.links : []) {
    byUrl.set(l.url, l.foundOn ?? []);
    byUrl.set(redactUrl(l.url), l.foundOn ?? []);
  }
  return (f) => (f.url && byUrl.get(f.url)?.length ? byUrl.get(f.url)! : null);
}

function headersResolver(data: HeadersData | null): Resolver {
  const pages = Array.isArray(data?.pages) ? data!.pages : [];
  const violations = new Map<string, { ruleId: string; cookie?: string }[]>();
  return (f) => {
    const cookie = f.locator?.startsWith("cookie:") ? f.locator.slice("cookie:".length) : undefined;
    const hit = pages.filter((p) => {
      let v = violations.get(p.pageId);
      if (!v) {
        try {
          v = evaluatePage(p);
        } catch {
          v = [];
        }
        violations.set(p.pageId, v);
      }
      return v.some((x) => x.ruleId === f.ruleId && (cookie === undefined || x.cookie === cookie));
    });
    return hit.length ? hit.map((p) => p.pageId) : null;
  };
}

/** Builds a resolver for every finding of the run. */
export function findingPagesResolver(inputs: RunInputs): (f: Finding) => FindingPages {
  const known = new Set((inputs.sitemap?.pages ?? []).map((p) => p.id));
  const resolvers: Record<string, Resolver> = {
    smoke: smokeResolver((inputs.results.get("smoke")?.data as SmokeData) ?? null),
    links: linksResolver((inputs.results.get("links")?.data as LinksData) ?? null),
    headers: headersResolver((inputs.results.get("headers")?.data as HeadersData) ?? null),
  };
  return (f) => {
    const fromData = resolvers[f.actionId]?.(f) ?? null;
    const ids = new Set<string>(fromData ?? []);
    if (f.pageId) ids.add(f.pageId);
    const pageIds = Array.from(ids).filter((id) => known.size === 0 || known.has(id));
    // form-validation counts failing cases in `occurrences`, not pages.
    const occurrencePages = f.actionId === "form-validation" ? 1 : Math.max(1, Number(f.occurrences) || 1);
    return { pageIds, count: Math.max(1, pageIds.length, fromData ? fromData.length : occurrencePages) };
  };
}

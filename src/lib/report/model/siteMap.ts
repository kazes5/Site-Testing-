// Site map summary and the per-page appendix. Pages come from sitemap.json (the crawl), forms
// from the extract result (labels, names, types and the required flag; never values), and
// findings are listed on every page they affect (see pages.ts).
import fs from "fs";
import path from "path";
import type { Finding } from "../../actions/types";
import type { ExtractData } from "../../extract/types";
import { ruleInfo } from "../rules";
import type { ReportPageAppendix, ReportSiteMap } from "../types";
import type { SkipReason } from "../../types";
import type { RunInputs } from "./load";
import type { FindingPages } from "./pages";
import { redactText, redactUrls, runRelative, safeUrl } from "./text";
import { SEVERITY_RANK } from "./issues";

export const GRAPH_IMAGE = "report/site-map.png";

function looksLikeUrl(s: string | undefined): s is string {
  return !!s && /^https?:\/\//i.test(s);
}

/** Dangerous links and controls that were never followed or clicked, from the crawl and from action events. */
function dangerousSkipped(inputs: RunInputs): ReportSiteMap["dangerousSkipped"] {
  const extract = inputs.results.get("extract")?.data as ExtractData | undefined;
  const pageOfSubmit = new Map<string, string>();
  for (const p of Object.values(extract?.pages ?? {})) for (const f of p.forms ?? []) if (f.submit?.locator) pageOfSubmit.set(f.submit.locator, p.url);

  const out: ReportSiteMap["dangerousSkipped"] = [];
  // The same link is often reported twice (the crawl with its label, the link checker
  // without): one entry per address + matched term, keeping the label when either has one.
  const add = (url: string, label: string | null, matched: string) => {
    const entry = { url: safeUrl(url) ?? url, label: label ? redactText(label, 200) : null, matched: redactText(matched, 200) };
    const same = out.find((o) => o.url === entry.url && o.matched === entry.matched && (o.label === null || entry.label === null || o.label === entry.label));
    if (same) {
      same.label ??= entry.label;
      return;
    }
    out.push(entry);
  };
  for (const e of inputs.events) {
    if (e.type !== "action_skipped_dangerous") continue;
    const url = looksLikeUrl(e.locator) ? e.locator : (e.locator && pageOfSubmit.get(e.locator)) || "";
    add(url, e.label ?? null, e.matched ?? "");
  }
  for (const s of inputs.sitemap?.skipped ?? []) {
    if (s.reason !== "dangerous") continue;
    // The crawler's events carry the link label; only add a crawl skip no event described.
    if (out.some((o) => o.url === (safeUrl(s.url) ?? s.url))) continue;
    add(s.url, null, s.detail ?? "dangerous-action list");
  }
  return out;
}

export function buildPageFindings(inputs: RunInputs, findings: Finding[], pagesOf: (f: Finding) => FindingPages): Map<string, ReportPageAppendix["findings"]> {
  const byPage = new Map<string, ReportPageAppendix["findings"]>();
  for (const f of findings) {
    const info = ruleInfo(f.ruleId);
    for (const pageId of pagesOf(f).pageIds) {
      const list = byPage.get(pageId) ?? [];
      list.push({
        ruleId: f.ruleId,
        actionId: f.actionId,
        severity: f.severity,
        title: redactText(f.title, 300),
        plainTitle: info.plainTitle,
        ...(f.locator ? { locator: redactUrls(f.locator).slice(0, 500) } : {}),
      });
      byPage.set(pageId, list);
    }
  }
  for (const list of byPage.values()) list.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.ruleId.localeCompare(b.ruleId));
  return byPage;
}

export function buildAppendix(inputs: RunInputs, pageFindings: Map<string, ReportPageAppendix["findings"]>): ReportPageAppendix[] {
  const extract = inputs.results.get("extract")?.data as ExtractData | undefined;
  return (inputs.sitemap?.pages ?? []).map((p) => {
    const structure = extract?.pages?.[p.id];
    return {
      pageId: p.id,
      url: safeUrl(p.url) ?? p.url,
      title: redactText(p.title ?? "", 300),
      status: p.status,
      screenshot: runRelative(p.screenshotFile),
      forms: (structure?.forms ?? []).map((f) => ({
        id: f.id,
        method: f.method,
        action: safeUrl(f.action) ?? f.action,
        fields: (f.fields ?? []).map((x) => ({ label: x.label ?? null, name: x.name ?? null, type: x.type, required: !!x.required })),
      })),
      findings: pageFindings.get(p.id) ?? [],
    };
  });
}

export function buildSiteMap(inputs: RunInputs, appendix: ReportPageAppendix[]): ReportSiteMap {
  const sm = inputs.sitemap;
  const pages = sm?.pages ?? [];
  const sources = { seed: 0, sitemap: 0, link: 0 };
  for (const p of pages) {
    for (const via of p.foundVia ?? []) if (via === "seed" || via === "sitemap" || via === "link") sources[via]++;
  }
  const notCrawled: Partial<Record<SkipReason, number>> = {};
  for (const s of sm?.skipped ?? []) notCrawled[s.reason] = (notCrawled[s.reason] ?? 0) + 1;
  const byId = new Map(appendix.map((a) => [a.pageId, a]));
  return {
    pages: pages.length,
    sources,
    robotsFound: !!sm?.discovery?.robots?.found,
    sitemapUrls: sm?.discovery?.sitemapUrls ?? 0,
    notCrawled,
    dangerousSkipped: dangerousSkipped(inputs),
    graphImage: fs.existsSync(path.join(inputs.runDir, GRAPH_IMAGE)) ? GRAPH_IMAGE : null,
    rows: pages.map((p) => ({
      pageId: p.id,
      url: safeUrl(p.url) ?? p.url,
      title: redactText(p.title ?? "", 300),
      status: p.status,
      depth: p.depth,
      foundVia: [...(p.foundVia ?? [])],
      findings: byId.get(p.id)?.findings.length ?? 0,
      forms: byId.get(p.id)?.forms.length ?? 0,
      screenshot: runRelative(p.screenshotFile),
    })),
  };
}

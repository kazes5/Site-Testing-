// The report model (PLAN.md §11): report/report.json is the single source for every report
// format and both editions. Built by src/lib/report/build.ts (dev A), rendered by
// src/lib/report/render/* (dev B) using the template in src/lib/report/template/* (UI expert),
// shown in-app at /runs/<id>/report (frontend).
import type { Severity } from "../actions/types";
import type { HostLabel, RunSettings, RunStatus, SafetyOptIns } from "../runs/types";
import type { SkipReason } from "../types";

/**
 * client    = plain language: no selectors, rule ids, requests or stack traces;
 * technical = everything.
 * One model serves both; the template decides what each edition shows.
 */
export type Edition = "client" | "technical";

export interface ReportModel {
  version: 1;
  generatedAt: string;
  toolVersion: string;
  run: {
    runId: string;
    url: string;
    finalOrigin: string;
    host: string;
    hostLabel: HostLabel;
    status: RunStatus;
    startedAt?: string;
    finishedAt?: string;
    durationMs?: number;
    headless: boolean;
    settings: RunSettings;
  };
  safety: {
    attestedAt: string;
    interactiveMode: "read-only" | "full";
    intrusiveAllowed: boolean;
    optIns: SafetyOptIns;
    confirmedHost: string | null;
    /** Shown prominently when form submissions or intrusive tests ran against production. */
    productionNotice: string | null;
  };
  actions: ReportActionMeta[];
  summary: ReportSummary;
  siteMap: ReportSiteMap;
  sections: ReportSection[]; // one per action that was part of the run, in catalog order
  pages: ReportPageAppendix[];
  methodology: { checks: { actionId: string; label: string; text: string }[]; limits: string[] };
  branding: ReportBranding | null;
}

export interface ReportActionMeta {
  id: string;
  label: string;
  category: string;
  status: string; // ActionStatus
  autoIncluded: boolean;
  options: unknown;
  error?: string;
  skipReason?: string;
}

export interface ReportScore {
  category: string; // e.g. "Functional", "Security"
  score: number | null; // 0–100; null when nothing in that category ran
  basis: string; // one line: how it was computed (shown in methodology)
}

export interface ReportIssue {
  rank: number; // 1 = most important
  ruleId: string;
  actionId: string;
  severity: Severity;
  title: string; // technical
  plainTitle: string; // client edition
  whatItMeans: string;
  recommendation: string;
  pages: number; // pages affected
  occurrences: number;
}

export interface ReportSummary {
  scores: ReportScore[];
  tests: { passed: number; failed: number; skipped: number };
  findingCounts: Record<Severity, number>;
  topIssues: ReportIssue[]; // at most 10, ranked by severity × pages affected
  narrative: { text: string; source: "template" | "ai"; model?: string };
}

export interface ReportPageRow {
  pageId: string;
  url: string;
  title: string;
  status: number;
  depth: number;
  foundVia: string[];
  findings: number;
  forms: number;
  screenshot: string | null; // run-relative path
}

export interface ReportSiteMap {
  pages: number;
  sources: { seed: number; sitemap: number; link: number };
  robotsFound: boolean;
  sitemapUrls: number;
  notCrawled: Partial<Record<SkipReason, number>>;
  dangerousSkipped: { url: string; label: string | null; matched: string }[];
  graphImage: string | null; // run-relative PNG (rendered by dev B), null until rendered
  rows: ReportPageRow[];
}

export interface ReportAffected {
  pageId?: string;
  url?: string;
  locator?: string; // technical edition only
  evidence?: { snippet?: string; screenshot?: string; request?: string; value?: string | number }; // request: technical only
}

export interface ReportFindingGroup {
  ruleId: string; // technical edition only
  severity: Severity;
  title: string;
  plainTitle: string;
  whatItMeans: string;
  whyItMatters: string;
  impact: string;
  recommendation: string;
  helpUrl?: string;
  occurrences: number;
  affected: ReportAffected[];
}

export interface ReportVisual {
  kind: "screenshot" | "table";
  title: string;
  file?: string; // run-relative image
  table?: { columns: string[]; rows: (string | number)[][] };
  edition?: Edition; // limit to one edition; omitted = both
}

export interface ReportSection {
  actionId: string;
  label: string;
  category: string;
  status: string;
  method: string; // what this action checks, in plain language
  metrics: { label: string; value: string | number; tone?: "good" | "warn" | "bad" }[];
  tests?: { passed: number; failed: number; skipped: number };
  findings: ReportFindingGroup[];
  visuals: ReportVisual[];
  error?: string;
  skipReason?: string;
}

export interface ReportPageAppendix {
  pageId: string;
  url: string;
  title: string;
  status: number;
  screenshot: string | null;
  forms: { id: string; method: string; action: string; fields: { label: string | null; name: string | null; type: string; required: boolean }[] }[];
  findings: { ruleId: string; actionId: string; severity: Severity; title: string; plainTitle: string; locator?: string }[];
}

/** Optional per-report branding (client edition cover). Stored in <runDir>/report/branding.json. */
export interface ReportBranding {
  clientName?: string;
  preparedBy?: string;
  intro?: string;
  logoDataUrl?: string; // data:image/png or data:image/jpeg base64 only (no SVG: it can carry script), at most 200 kB
}

export type ReportFormat = "html" | "pdf" | "json" | "csv-findings" | "csv-tests";

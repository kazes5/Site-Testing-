// The executive-summary narrative. Always written from a template; when an LLM provider is
// configured (src/lib/analyzer.ts: ANTHROPIC_API_KEY, else OPENROUTER_API_KEY) an AI-written
// version replaces it, labelled source "ai". The AI only ever sees the plain-language facts
// below (counts, scores, client wording of the top issues): no URLs beyond the host, no rule
// ids, no evidence, no secrets. Any AI failure falls back to the template.
import type { AnalyzerProvider } from "../../analyzer";
import type { Severity } from "../../actions/types";
import type { ReportSummary } from "../types";
import { formatDate, listJoin, plural } from "./text";

export interface NarrativeFacts {
  host: string;
  date: string; // ISO
  runStatus: string;
  pages: number;
  checks: string[]; // labels of the checks that produced results (mapping and suite steps excluded)
  failedChecks: string[]; // labels of checks that failed, were skipped or cancelled
  tests: { passed: number; failed: number; skipped: number };
  findingCounts: Record<Severity, number>;
  topIssues: string[]; // client wording, most important first
  scores: { category: string; score: number }[];
  readOnlyForms: boolean; // interactive checks ran in read-only mode
  productionNotice: boolean;
}

const SEVERITY_WORDS: Severity[] = ["critical", "serious", "moderate", "minor", "info"];

function lowerFirst(s: string): string {
  return s ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}

export function templateNarrative(f: NarrativeFacts): string {
  const paragraphs: string[] = [];
  const date = formatDate(f.date);

  if (f.pages === 0) {
    paragraphs.push(`On ${date} we tried to check ${f.host}, but no pages could be mapped, so the page-level checks had nothing to test.`);
  } else {
    const checks = f.checks.length ? ` with ${plural(f.checks.length, "automated check")} (${listJoin(f.checks)})` : "";
    paragraphs.push(`On ${date} we checked ${plural(f.pages, "page")} of ${f.host}${checks}.`);
  }

  const total = SEVERITY_WORDS.reduce((a, s) => a + (f.findingCounts[s] ?? 0), 0);
  const testTotal = f.tests.passed + f.tests.failed + f.tests.skipped;
  const results: string[] = [];
  if (testTotal > 0) {
    const parts = [`${f.tests.passed} passed`, f.tests.failed ? `${f.tests.failed} failed` : null, f.tests.skipped ? `${f.tests.skipped} could not be run` : null].filter(
      Boolean
    ) as string[];
    results.push(`Of ${plural(testTotal, "automated test")}, ${listJoin(parts)}.`);
  }
  if (total === 0) {
    results.push(f.checks.length ? "The checks found no issues." : "No issues were recorded.");
  } else {
    const bySeverity = SEVERITY_WORDS.filter((s) => f.findingCounts[s] > 0).map((s) => `${f.findingCounts[s]} ${s === "info" ? "informational" : s}`);
    results.push(`We found ${plural(total, "issue")}: ${listJoin(bySeverity)}.`);
    if (f.topIssues.length) {
      const top = f.topIssues.slice(0, 3).map(lowerFirst);
      results.push(top.length === 1 ? `The one to address first: ${top[0]}.` : `The most important to address first: ${top.join("; ")}.`);
    }
  }
  if (f.scores.length) results.push(`Scores: ${f.scores.map((s) => `${s.category} ${s.score}/100`).join(", ")}.`);
  if (results.length) paragraphs.push(results.join(" "));

  const caveats: string[] = [];
  if (f.runStatus === "cancelled") caveats.push("The run was cancelled before every check had finished, so this report covers only the checks that completed.");
  else if (f.runStatus === "failed" || f.runStatus === "interrupted") caveats.push("The run stopped early, so this report covers only the checks that completed.");
  if (f.failedChecks.length) caveats.push(`${listJoin(f.failedChecks)} could not be completed; ${f.failedChecks.length === 1 ? "its results are" : "their results are"} missing from this report.`);
  if (f.readOnlyForms) caveats.push(`Because ${f.host} is treated as a live production site, the form checks ran in read-only mode: no form was actually submitted.`);
  if (f.productionNotice) caveats.push("At your request, some checks were allowed to send data to the live site; see the notice in this report.");
  if (caveats.length) paragraphs.push(caveats.join(" "));

  return paragraphs.join("\n\n");
}

// ---------- AI-written ----------

/** 1×1 transparent PNG: the shared provider is a vision call and always attaches an image. */
const PLACEHOLDER_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const SYSTEM = `You write the executive summary of a website quality report for a non-technical client.
Use only the facts in the JSON you are given; never invent pages, numbers, causes or fixes.
Write two or three short paragraphs of plain prose, at most 170 words in total: what was checked,
what was found (most important first) and any caveats. No headings, lists, markdown, code,
rule identifiers or URLs. Be calm and factual: do not exaggerate risks, and say plainly when
something is a best practice rather than a problem. The attached image is a blank placeholder; ignore it.`;

export function aiPrompt(f: NarrativeFacts): string {
  return `Facts about the test run (JSON):\n${JSON.stringify({ ...f, date: formatDate(f.date) }, null, 2)}\n\nWrite the summary now.`;
}

/** Strips formatting the model may add anyway; empty when nothing usable is left. */
export function cleanAiText(raw: string): string {
  return String(raw ?? "")
    .replace(/```[a-z]*\n?|```/gi, "")
    .replace(/^\s*#+.*$/gm, "") // headings are dropped entirely
    .replace(/\*\*([\s\S]+?)\*\*/g, "$1")
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 2000);
}

export async function aiNarrative(
  facts: NarrativeFacts,
  provider: AnalyzerProvider,
  timeoutMs = 60_000
): Promise<ReportSummary["narrative"]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("AI narrative timed out")), timeoutMs);
  });
  try {
    const raw = await Promise.race([provider.complete({ system: SYSTEM, text: aiPrompt(facts), imageBase64: PLACEHOLDER_PNG }), timeout]);
    const text = cleanAiText(raw);
    if (text.length < 40) throw new Error("AI narrative was empty");
    return { text, source: "ai", model: `${provider.name}: ${provider.model}` };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** AI-written when a provider is given and answers; otherwise the template. */
export async function buildNarrative(
  facts: NarrativeFacts,
  provider: AnalyzerProvider | null,
  opts: { timeoutMs?: number; onError?(err: unknown): void } = {}
): Promise<ReportSummary["narrative"]> {
  if (provider) {
    try {
      return await aiNarrative(facts, provider, opts.timeoutMs);
    } catch (err) {
      opts.onError?.(err);
    }
  }
  return { text: templateNarrative(facts), source: "template" };
}

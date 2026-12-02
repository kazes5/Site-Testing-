// Pure logic for the performance action: grading in-page metrics (Core Web Vitals
// thresholds) and grouping them into findings.
import type { PerfGrade, PerfMetrics, PerfPage } from "../actions/results";
import type { FindingInput, Severity } from "../actions/types";

type Graded = "ttfbMs" | "lcpMs" | "cls" | "transferBytes" | "requests";

interface Threshold {
  good: number; // ≤ good → good
  poor: number; // > poor → poor
  ruleId: string;
  severity: Record<Exclude<PerfGrade, "good">, Severity>;
  title: string;
  unit: (v: number) => string;
  recommendation: string;
}

const ms = (v: number) => `${Math.round(v)} ms`;
const mb = (v: number) => `${(v / 1_000_000).toFixed(1)} MB`;

export const PERF_THRESHOLDS: Record<Graded, Threshold> = {
  lcpMs: {
    good: 2500,
    poor: 4000,
    ruleId: "performance:slow-lcp",
    severity: { "needs-improvement": "moderate", poor: "serious" },
    title: "Main content appears slowly (LCP)",
    unit: ms,
    recommendation: "Make the largest element (hero image or headline) load first: compress and size images, preload the hero image, and cut render-blocking CSS and scripts.",
  },
  cls: {
    good: 0.1,
    poor: 0.25,
    ruleId: "performance:layout-shift",
    severity: { "needs-improvement": "moderate", poor: "serious" },
    title: "Content jumps while the page loads (CLS)",
    unit: (v) => v.toFixed(2),
    recommendation: "Reserve space for images, ads and embeds (width/height or aspect-ratio), and avoid inserting content above what is already shown.",
  },
  ttfbMs: {
    good: 800,
    poor: 1800,
    ruleId: "performance:slow-server",
    severity: { "needs-improvement": "moderate", poor: "serious" },
    title: "Server responds slowly (TTFB)",
    unit: ms,
    recommendation: "Speed up the server response: cache pages (CDN or server cache), optimise slow database queries, and check hosting capacity.",
  },
  transferBytes: {
    good: 2_000_000,
    poor: 5_000_000,
    ruleId: "performance:heavy-page",
    severity: { "needs-improvement": "moderate", poor: "serious" },
    title: "Page is heavy to download",
    unit: mb,
    recommendation: "Compress and resize images (WebP/AVIF), remove unused scripts and styles, and enable gzip or brotli compression.",
  },
  requests: {
    good: 80,
    poor: 150,
    ruleId: "performance:many-requests",
    severity: { "needs-improvement": "minor", poor: "moderate" },
    title: "Page makes many requests",
    unit: (v) => `${v} requests`,
    recommendation: "Combine or remove scripts, styles and third-party tags, and lazy-load images below the fold.",
  },
};

function grade(v: number, t: Threshold): PerfGrade {
  return v <= t.good ? "good" : v > t.poor ? "poor" : "needs-improvement";
}

export function gradeMetrics(m: PerfMetrics): PerfPage["grades"] {
  const out: PerfPage["grades"] = {};
  for (const key of Object.keys(PERF_THRESHOLDS) as Graded[]) {
    const v = m[key];
    if (typeof v === "number") out[key] = grade(v, PERF_THRESHOLDS[key]);
  }
  return out;
}

/** One finding per metric across pages, located on the worst page. */
export function performanceFindings(pages: PerfPage[]): FindingInput[] {
  const out: FindingInput[] = [];
  for (const key of Object.keys(PERF_THRESHOLDS) as Graded[]) {
    const t = PERF_THRESHOLDS[key];
    const hit = pages.filter((p) => p.metrics && p.grades[key] && p.grades[key] !== "good");
    if (!hit.length) continue;
    hit.sort((a, b) => (b.metrics![key] as number) - (a.metrics![key] as number));
    const worst = hit[0];
    const worstGrade = worst.grades[key] as Exclude<PerfGrade, "good">;
    const value = worst.metrics![key] as number;
    const list = hit.slice(0, 5).map((p) => `${new URL(p.url).pathname} (${t.unit(p.metrics![key] as number)})`);
    out.push({
      ruleId: t.ruleId,
      severity: t.severity[worstGrade],
      title: t.title,
      description: `${hit.length} page(s) above the recommended ${t.unit(t.good)}: ${list.join(", ")}${hit.length > 5 ? ` (+${hit.length - 5} more)` : ""}.`,
      recommendation: t.recommendation,
      url: worst.url,
      pageId: worst.pageId,
      occurrences: hit.length,
      evidence: { value: t.unit(value) },
    });
  }
  return out;
}

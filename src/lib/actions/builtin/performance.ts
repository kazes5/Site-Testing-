// performance: a page collector on discover. Measures each page during the crawl from the
// browser's own timing APIs: time to first byte, DOMContentLoaded and load, Largest
// Contentful Paint and Cumulative Layout Shift (PerformanceObserver), bytes transferred and
// request count. A single unthrottled visit from this machine, not field data or Lighthouse.
import type { PerfMetrics, PerfPage, PerformanceData } from "../results";
import { gradeMetrics, performanceFindings } from "../../checks/performance";
import { redactUrl } from "../../safety/redact";
import type { ActionDefinition } from "../types";

// Passed as a string so no bundler helper leaks into the page; runs before page scripts.
const VITALS_INIT = `(() => {
  const v = (window.__seVitals = { lcp: null, cls: 0 });
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) v.lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) v.cls += e.value; }).observe({ type: "layout-shift", buffered: true });
  } catch (e) {}
})()`;

const READ_METRICS = `(async () => {
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const lcpBuffered = await new Promise((resolve) => {
    let last = null;
    const done = setTimeout(() => resolve(last), 300);
    try {
      new PerformanceObserver((l) => { const e = l.getEntries(); if (e.length) { last = e[e.length - 1].startTime; clearTimeout(done); resolve(last); } }).observe({ type: "largest-contentful-paint", buffered: true });
    } catch (e) { clearTimeout(done); resolve(null); }
  });
  const nav = performance.getEntriesByType("navigation")[0];
  const res = performance.getEntriesByType("resource");
  const v = window.__seVitals || { lcp: null, cls: null };
  const pos = (n) => (typeof n === "number" && n > 0 ? Math.round(n) : null);
  const bytes = (nav ? nav.transferSize || nav.encodedBodySize || 0 : 0) + res.reduce((s, r) => s + (r.transferSize || r.encodedBodySize || 0), 0);
  return {
    ttfbMs: nav ? pos(nav.responseStart) : null,
    domContentLoadedMs: nav ? pos(nav.domContentLoadedEventEnd) : null,
    loadMs: nav ? pos(nav.loadEventEnd) : null,
    lcpMs: lcpBuffered != null ? Math.round(lcpBuffered) : v.lcp == null ? null : Math.round(v.lcp),
    cls: v.cls == null ? null : Math.round(v.cls * 1000) / 1000,
    transferBytes: bytes,
    requests: res.length + 1,
  };
})()`;

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

export const performanceAction: ActionDefinition<Record<string, never>, PerformanceData> = {
  id: "performance",
  label: "Performance",
  description:
    "Measures every mapped page during the crawl: server response time, Largest Contentful Paint, layout shift, page weight and number of requests, graded against Google's Core Web Vitals thresholds.",
  category: "Non-functional",
  kind: "page-collector",
  risk: "passive",
  dependsOn: ["discover"],
  defaultOptions: {},

  collector(ctx) {
    const pages: PerfPage[] = [];
    const instrumented = new WeakSet<object>();
    return {
      async beforeNavigate(page) {
        if (instrumented.has(page)) return;
        try {
          await page.addInitScript({ content: VITALS_INIT });
          instrumented.add(page);
        } catch {
          // a closed page: afterLoad records the error
        }
      },
      async afterLoad(page, pc) {
        const entry: PerfPage = { pageId: pc.pageId, url: redactUrl(pc.url), metrics: null, grades: {} };
        try {
          const metrics = (await page.evaluate(READ_METRICS)) as PerfMetrics;
          entry.metrics = metrics;
          entry.grades = gradeMetrics(metrics);
        } catch (err) {
          entry.error = (err instanceof Error ? err.message : String(err)).split("\n")[0].slice(0, 300);
          ctx.log("warn", `Performance metrics unavailable for ${entry.url}: ${entry.error}`);
        }
        pages.push(entry);
      },
      finalize() {
        for (const f of performanceFindings(pages)) ctx.finding(f);
        return { pages };
      },
    };
  },

  summarize(d) {
    const ok = d.pages.filter((p) => p.metrics);
    const lcp = median(ok.map((p) => p.metrics!.lcpMs).filter((v): v is number => v !== null));
    const ttfb = median(ok.map((p) => p.metrics!.ttfbMs).filter((v): v is number => v !== null));
    const heaviest = Math.max(0, ...ok.map((p) => p.metrics!.transferBytes));
    const good = ok.filter((p) => Object.values(p.grades).every((g) => g === "good")).length;
    return {
      score: ok.length ? Math.round((good / ok.length) * 100) : undefined,
      metrics: [
        { label: "Median LCP", value: lcp === null ? "n/a" : `${lcp} ms`, tone: lcp === null ? undefined : lcp <= 2500 ? "good" : lcp <= 4000 ? "warn" : "bad" },
        { label: "Median TTFB", value: ttfb === null ? "n/a" : `${ttfb} ms`, tone: ttfb === null ? undefined : ttfb <= 800 ? "good" : ttfb <= 1800 ? "warn" : "bad" },
        { label: "Heaviest page", value: `${(heaviest / 1_000_000).toFixed(1)} MB`, tone: heaviest <= 2_000_000 ? "good" : heaviest <= 5_000_000 ? "warn" : "bad" },
      ],
    };
  },
};

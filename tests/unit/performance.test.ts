import { describe, expect, it } from "vitest";
import { chromium } from "playwright";
import { gradeMetrics, performanceFindings } from "@/lib/checks/performance";
import { performanceAction } from "@/lib/actions/builtin/performance";
import type { PerfMetrics, PerformanceData } from "@/lib/actions/results";
import { fakeCollectorCtx } from "./collectorCtx";

const none: PerfMetrics = { ttfbMs: null, domContentLoadedMs: null, loadMs: null, lcpMs: null, cls: null, transferBytes: 0, requests: 0 };

describe("gradeMetrics", () => {
  it("grades at the boundaries", () => {
    const g = gradeMetrics({ ttfbMs: 800, domContentLoadedMs: 1, loadMs: 1, lcpMs: 4001, cls: 0.1, transferBytes: 2_200_000, requests: 5 });
    expect(g).toEqual({ ttfbMs: "good", lcpMs: "poor", cls: "good", transferBytes: "needs-improvement", requests: "good" });
  });
  it("null metrics are not graded", () => {
    const g = gradeMetrics(none);
    expect(g).not.toHaveProperty("lcpMs");
    expect(g).not.toHaveProperty("ttfbMs");
    expect(g).not.toHaveProperty("cls");
  });
});

describe("performanceFindings", () => {
  const pg = (id: string, m: Partial<PerfMetrics>) => {
    const metrics = { ...none, ...m };
    return { pageId: id, url: `http://x/${id}`, metrics, grades: gradeMetrics(metrics) };
  };
  it("one finding per rule, severity from the worst page", () => {
    const f = performanceFindings([pg("a", { ttfbMs: 1000 }), pg("b", { ttfbMs: 2000 })]);
    expect(f).toEqual([expect.objectContaining({ ruleId: "performance:slow-server", severity: "serious", occurrences: 2, pageId: "b" })]);
  });
  it("needs-improvement only → moderate; requests rule tops out at moderate", () => {
    const f = performanceFindings([pg("a", { lcpMs: 3000, requests: 200 })]);
    expect(Object.fromEntries(f.map((x) => [x.ruleId, x.severity]))).toEqual({ "performance:slow-lcp": "moderate", "performance:many-requests": "moderate" });
  });
  it("pages without metrics (errors) are ignored", () => {
    expect(performanceFindings([{ pageId: "e", url: "http://x/e", metrics: null, grades: {}, error: "boom" }])).toEqual([]);
  });
});

describe("performance collector", () => {
  it("collectorSurvivesBrokenPage: afterLoad on a closed page records error, does not throw", async () => {
    const browser = await chromium.launch();
    try {
      const page = await (await browser.newContext()).newPage();
      await page.close();
      const ctx = fakeCollectorCtx();
      const c = performanceAction.collector!(ctx, performanceAction.defaultOptions);
      const pc = { url: "http://127.0.0.1/x", depth: 0, pageId: "p1" };
      await expect(c.beforeNavigate?.(page, pc)).resolves.toBeUndefined();
      await expect(c.afterLoad(page, pc)).resolves.toBeUndefined();
      const data = (await c.finalize()) as PerformanceData;
      expect(data.pages[0]).toMatchObject({ pageId: "p1", metrics: null });
      expect(typeof data.pages[0].error).toBe("string");
    } finally {
      await browser.close();
    }
  });
});

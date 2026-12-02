// Acceptance: the Phase 5 non-functional actions on the /qa/nf/ ground truth. Two runs:
// run 1 creates the visual baseline (variant "a"), run 2 switches /qa/nf/changing to
// variant "b" and must flag only that page (the #now clock is masked).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { A11yData, PerformanceData, ResponsiveData, VisualData } from "@/lib/actions/results";
import { actionStatuses, findingIsOn, findingsByRule, openRun, QaEnv, QaRun, samePath, startQaEnv } from "./helpers";

const ACTIONS = ["discover", "a11y", "performance", "responsive", { id: "visual", options: { maskSelectors: ["#now"] } }];

let env: QaEnv;
let run1: QaRun;
let run2: QaRun;

async function nfRun(): Promise<QaRun> {
  const created = env.manager.createRun({
    url: `${env.site.url}qa/nf/`,
    actions: ACTIONS.map((a) => (typeof a === "string" ? { id: a } : a)),
    attestation: true,
    settings: { maxPages: 20, maxDepth: 2 },
  });
  await env.manager.idle();
  return openRun(env, created.runId);
}

beforeAll(async () => {
  env = await startQaEnv();
  run1 = await nfRun();
  env.site.setVisualVariant("b");
  run2 = await nfRun();
});
afterAll(() => env?.close());

describe("non-functional preset on /qa/nf/", () => {
  it("every action succeeds in both runs", () => {
    for (const r of [run1, run2]) expect(actionStatuses(r.state)).toEqual({ discover: "succeeded", a11y: "succeeded", performance: "succeeded", responsive: "succeeded", visual: "succeeded" });
  });

  it("a11y: the known problems are on /qa/nf/a11y and nothing on /qa/nf/clean", () => {
    const r = run1.result<A11yData>("a11y");
    for (const rule of ["a11y:image-alt", "a11y:label", "a11y:button-name", "a11y:color-contrast", "a11y:keyboard-unreachable"]) {
      const f = findingsByRule(r.findings, rule);
      expect(f, rule).toHaveLength(1);
      expect(findingIsOn(f[0], run1, "/qa/nf/a11y"), rule).toBe(true);
    }
    expect(findingsByRule(r.findings, "a11y:focus-not-visible")[0].description).toContain(".nofocus");
    const clean = r.data.pages.find((p) => samePath(p.url, "/qa/nf/clean"))!;
    expect(clean.violations).toEqual([]);
    expect(clean.keyboard).toMatchObject({ unreachable: [], noVisibleFocus: [], trapped: null });
  });

  it("performance: /qa/nf/slow is slow and heavy, with an LCP measured", () => {
    const r = run1.result<PerformanceData>("performance");
    const slow = r.data.pages.find((p) => samePath(p.url, "/qa/nf/slow"))!;
    expect(slow.metrics!.ttfbMs).toBeGreaterThanOrEqual(1000);
    expect(slow.metrics!.transferBytes).toBeGreaterThanOrEqual(2_200_000);
    expect(slow.metrics!.lcpMs).not.toBeNull();
    const heavy = findingsByRule(r.findings, "performance:heavy-page");
    expect(heavy).toHaveLength(1);
    expect(findingIsOn(heavy[0], run1, "/qa/nf/slow")).toBe(true);
  });

  it("responsive: /qa/nf/wide overflows on phone (not desktop); /qa/nf/clean never", () => {
    const r = run1.result<ResponsiveData>("responsive");
    const f = findingsByRule(r.findings, "responsive:horizontal-overflow");
    expect(f).toHaveLength(1);
    expect(findingIsOn(f[0], run1, "/qa/nf/wide")).toBe(true);
    expect(f[0].device).toBe("phone");
    const wideDesktop = r.data.cells.filter((c) => samePath(c.url, "/qa/nf/wide") && c.device === "desktop");
    expect(wideDesktop.length).toBeGreaterThan(0);
    for (const c of wideDesktop) expect(c.overflowPx).toBeLessThanOrEqual(1);
    for (const c of r.data.cells.filter((x) => samePath(x.url, "/qa/nf/clean"))) expect(c.overflowPx).toBeLessThanOrEqual(1);
    expect(r.data.browsers).toContain("chromium");
    for (const b of ["firefox", "webkit"] as const) expect(r.data.browsers.includes(b) || r.data.skippedBrowsers.some((s) => s.browser === b)).toBe(true);
  });

  it("visual run 1 creates the baseline", () => {
    const r = run1.result<VisualData>("visual");
    expect(r.data.baselineRunId).toBeNull();
    expect(r.data.pages.length).toBeGreaterThanOrEqual(5);
    expect(new Set(r.data.pages.map((p) => p.status))).toEqual(new Set(["baseline-created"]));
    expect(findingsByRule(r.findings, /^visual:/)).toEqual([]);
  });

  it("visual run 2 flags only /qa/nf/changing (the masked clock does not count)", () => {
    const r = run2.result<VisualData>("visual");
    expect(r.data.baselineRunId).toBe(run1.runId);
    const status = Object.fromEntries(r.data.pages.map((p) => [p.key, p.status]));
    expect(status["/qa/nf/changing"]).toBe("changed");
    for (const [key, s] of Object.entries(status)) if (key !== "/qa/nf/changing") expect(s, key).toBe("unchanged");
    const f = findingsByRule(r.findings, "visual:changed");
    expect(f).toHaveLength(1);
    expect(r.data.pages.find((p) => p.key === "/qa/nf/changing")!.diff).toMatch(/^actions\/visual\/diffs\/.+\.png$/);
  });
});

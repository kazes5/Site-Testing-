import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { chromium } from "playwright";
import { compareToBaseline, diffImages, pageKey, pickBaseline, visualFindings } from "@/lib/checks/visual";
import { visualAction } from "@/lib/actions/builtin/visual";
import type { VisualData } from "@/lib/actions/results";
import { fakeCollectorCtx } from "./collectorCtx";
import { useTempDataDir } from "./helpers";

function png(w: number, h: number, hex: string, dot?: { x: number; y: number; hex: string }): Buffer {
  const img = new PNG({ width: w, height: h });
  const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b] = rgb(dot && dot.x === x && dot.y === y ? dot.hex : hex);
      const i = (y * w + x) * 4;
      img.data[i] = r;
      img.data[i + 1] = g;
      img.data[i + 2] = b;
      img.data[i + 3] = 255;
    }
  return PNG.sync.write(img);
}

describe("visual", () => {
  it("pageKey: path + search, no trailing slash, no fragment", () => {
    expect(pageKey("http://x/qa/nf/?a=1#top")).toBe("/qa/nf?a=1");
    expect(pageKey("http://x/")).toBe("/");
  });

  it("identical images → 0; one differing pixel in 10×10 → 0.01", () => {
    expect(diffImages(png(10, 10, "#ffffff"), png(10, 10, "#ffffff"), 0.1).diffRatio).toBe(0);
    const r = diffImages(png(10, 10, "#ffffff"), png(10, 10, "#ffffff", { x: 0, y: 0, hex: "#000000" }), 0.1);
    expect(r.diffRatio).toBeCloseTo(0.01);
    expect(r.sizeChanged).toBe(false);
    expect(PNG.sync.read(r.diffPng).width).toBe(10);
  });

  it("different heights do not throw and flag sizeChanged", () => {
    const r = diffImages(png(10, 10, "#ffffff"), png(10, 20, "#ffffff"), 0.1);
    expect(r).toMatchObject({ sizeChanged: true });
    expect(r.diffRatio).toBeCloseTo(0.5);
  });

  it("pickBaseline: latest earlier same-origin run with visual; explicit wrong id throws", () => {
    const runs = [
      { runId: "run-1", url: "http://x/", createdAt: "2026-12-01T00:00:00Z", visualSucceeded: true },
      { runId: "run-2", url: "http://x/a", createdAt: "2026-12-01T01:00:00Z", visualSucceeded: true },
      { runId: "run-3", url: "http://y/", createdAt: "2026-12-01T02:00:00Z", visualSucceeded: true },
      { runId: "run-4", url: "http://x/", createdAt: "2026-12-01T03:00:00Z", visualSucceeded: false },
      { runId: "run-6", url: "http://x/", createdAt: "2026-12-03T00:00:00Z", visualSucceeded: true },
    ];
    const cur = { runId: "run-5", url: "http://x/", createdAt: "2026-12-02T00:00:00Z" };
    expect(pickBaseline(runs, cur)).toBe("run-2");
    expect(pickBaseline(runs, cur, "run-1")).toBe("run-1");
    expect(() => pickBaseline(runs, cur, "run-3")).toThrow(/not found for this site/);
    expect(() => pickBaseline(runs, cur, "run-404")).toThrow(/not found for this site/);
    expect(pickBaseline([], cur)).toBeNull();
  });

  it("compareToBaseline: no baseline → baseline-created; added/removed pages → new/missing; over threshold → changed", () => {
    const cur = [
      { key: "/a", url: "http://x/a", pageId: "p1", file: "a" },
      { key: "/new", url: "http://x/new", pageId: "p2", file: "n" },
    ];
    expect(compareToBaseline(cur, null, () => ({ diffRatio: 0, sizeChanged: false }), 0.01).map((p) => p.status)).toEqual(["baseline-created", "baseline-created"]);
    const base = [
      { key: "/a", url: "http://x/a", file: "a0" },
      { key: "/gone", url: "http://x/gone", file: "g0" },
    ];
    const r = compareToBaseline(cur, base, () => ({ diffRatio: 0.2, sizeChanged: false }), 0.01);
    expect(Object.fromEntries(r.map((p) => [p.key, p.status]))).toEqual({ "/a": "changed", "/new": "new-page", "/gone": "missing-page" });
    expect(r.find((p) => p.key === "/a")).toMatchObject({ diffRatio: 0.2, baseline: "a0", current: "a" });
    const same = compareToBaseline(cur.slice(0, 1), base.slice(0, 1), () => ({ diffRatio: 0.005, sizeChanged: false }), 0.01);
    expect(same[0].status).toBe("unchanged");
    const grown = compareToBaseline(cur.slice(0, 1), base.slice(0, 1), () => ({ diffRatio: 0.5, sizeChanged: true }), 0.01);
    expect(grown[0].status).toBe("size-changed");
  });

  it("compareToBaseline: a diff that throws becomes an error entry, not a crash", () => {
    const r = compareToBaseline([{ key: "/a", url: "http://x/a", pageId: "p1", file: "a" }], [{ key: "/a", url: "http://x/a", file: "a0" }], () => {
      throw new Error("bad png");
    }, 0.01);
    expect(r[0]).toMatchObject({ status: "error", error: "bad png" });
  });

  it("visualFindings: changed → moderate, size-changed → minor; created/new/missing → none", () => {
    const f = visualFindings([
      { key: "/a", url: "http://x/a", pageId: "p1", status: "changed", diffRatio: 0.2, diff: "actions/visual/diffs/a.png" },
      { key: "/b", url: "http://x/b", pageId: "p2", status: "size-changed", diffRatio: 0.3 },
      { key: "/c", url: "http://x/c", status: "baseline-created" },
      { key: "/d", url: "http://x/d", status: "new-page" },
      { key: "/e", url: "http://x/e", status: "missing-page" },
    ]);
    expect(f.map((x) => [x.ruleId, x.severity])).toEqual([
      ["visual:changed", "moderate"],
      ["visual:size-changed", "minor"],
    ]);
    expect(f[0].evidence).toMatchObject({ value: "20.0%", screenshot: "actions/visual/diffs/a.png" });
  });

  it("collectorSurvivesBrokenPage: afterLoad on a closed page records error, does not throw", async () => {
    const browser = await chromium.launch();
    try {
      const page = await (await browser.newContext()).newPage();
      await page.close();
      const dir = useTempDataDir();
      const ctx = fakeCollectorCtx({ runDir: dir, actionDir: `${dir}/actions/visual` });
      const c = visualAction.collector!(ctx, visualAction.defaultOptions);
      const pc = { url: "http://127.0.0.1/x", depth: 0, pageId: "p1" };
      await expect(c.afterLoad(page, pc)).resolves.toBeUndefined();
      const data = (await c.finalize()) as VisualData;
      expect(data.pages[0]).toMatchObject({ pageId: "p1", status: "error" });
    } finally {
      await browser.close();
    }
  });
});

import { describe, expect, it } from "vitest";
import { chromium } from "playwright";
import { a11yFindings, analyzeTabSequence } from "@/lib/checks/a11y";
import { a11yAction } from "@/lib/actions/builtin/a11y";
import type { A11yData } from "@/lib/actions/results";
import { fakeCollectorCtx } from "./collectorCtx";

const step = (selector: string | null, focusVisible = true) => ({ selector, focusVisible });

describe("analyzeTabSequence", () => {
  it("unreachable = focusable never visited; body/iframe steps ignored", () => {
    const r = analyzeTabSequence(["#a", "#b", "#fake"], [step("#a"), step(null, false), step("#b", false)]);
    expect(r).toEqual({ focusable: 3, reached: 2, unreachable: ["#fake"], noVisibleFocus: ["#b"], trapped: null });
  });
  it("no focusable elements → nothing flagged", () => {
    expect(analyzeTabSequence([], Array(60).fill(step(null, false)))).toMatchObject({ focusable: 0, unreachable: [], noVisibleFocus: [], trapped: null });
  });
  it("5× same element with unreached elements left → trap; cycling through all is not", () => {
    expect(analyzeTabSequence(["#m", "#x"], Array(5).fill(step("#m"))).trapped).toBe("#m");
    expect(analyzeTabSequence(["#a", "#b"], [..."ababab"].map((c) => step(`#${c}`))).trapped).toBeNull();
  });
});

describe("a11yFindings", () => {
  it("groups axe violations per rule across pages with occurrences", () => {
    const v = { rule: "image-alt", impact: "critical" as const, help: "Images must have alternate text", helpUrl: "https://dequeuniversity.com/rules/axe/4.10/image-alt", nodes: 1, targets: ["img"] };
    const f = a11yFindings([
      { pageId: "p1", url: "http://x/a", violations: [v], keyboard: null },
      { pageId: "p2", url: "http://x/b", violations: [v], keyboard: null },
    ]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ ruleId: "a11y:image-alt", severity: "critical", occurrences: 2, helpUrl: v.helpUrl, title: v.help, locator: "img" });
  });
  it("keyboard results become keyboard-unreachable / focus-not-visible / focus-trap findings", () => {
    const f = a11yFindings([{ pageId: "p1", url: "http://x/a", violations: [], keyboard: { focusable: 3, reached: 1, unreachable: ["#fake"], noVisibleFocus: ["a.nofocus"], trapped: "#m" } }]);
    expect(Object.fromEntries(f.map((x) => [x.ruleId, x.severity]))).toEqual({
      "a11y:keyboard-unreachable": "serious",
      "a11y:focus-not-visible": "moderate",
      "a11y:focus-trap": "serious",
    });
    expect(f.find((x) => x.ruleId === "a11y:focus-not-visible")!.description).toContain("a.nofocus");
  });
});

describe("a11y collector", () => {
  it("collectorSurvivesBrokenPage: afterLoad on a closed page records error, does not throw", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.close();
      const ctx = fakeCollectorCtx();
      const c = a11yAction.collector!(ctx, a11yAction.defaultOptions);
      const pc = { url: "http://127.0.0.1/x", depth: 0, pageId: "p1" };
      await c.beforeNavigate?.(page, pc);
      await expect(c.afterLoad(page, pc)).resolves.toBeUndefined();
      const data = (await c.finalize()) as A11yData;
      expect(data.pages[0]).toMatchObject({ pageId: "p1", violations: [], keyboard: null });
      expect(typeof data.pages[0].error).toBe("string");
    } finally {
      await browser.close();
    }
  });
});

describe("keyboard pass in a real page", () => {
  async function kb(html: string) {
    const browser = await chromium.launch();
    try {
      const page = await (await browser.newContext()).newPage();
      await page.setContent(html);
      const ctx = fakeCollectorCtx();
      const c = a11yAction.collector!(ctx, a11yAction.defaultOptions);
      await c.afterLoad(page, { url: "http://127.0.0.1/kb", depth: 0, pageId: "kb" });
      return ((await c.finalize()) as A11yData).pages[0].keyboard!;
    } finally {
      await browser.close();
    }
  }

  it("a radio group is one tab stop: its other options are not 'unreachable'", async () => {
    const k = await kb(`<main><h1>Shipping</h1><fieldset><legend>Speed</legend>
      <label><input type="radio" name="ship" value="a" checked> Standard</label>
      <label><input type="radio" name="ship" value="b"> Express</label>
      <label><input type="radio" name="ship" value="c"> Overnight</label></fieldset>
      <button>Continue</button></main>`);
    expect(k.unreachable).toEqual([]);
  });

  it("tab stops inside an iframe do not use up the budget for elements after it", async () => {
    const inner = Array.from({ length: 15 }, (_, i) => `<button>b${i}</button>`).join("");
    const k = await kb(`<main><a href="#a">first</a><iframe title="widget" srcdoc="${inner}"></iframe><a href="#b" id="after">after</a></main>`);
    expect(k.unreachable).toEqual([]);
  });
});

describe("collector order", () => {
  it("a11y (presses Tab) runs after the measuring collectors performance and visual", async () => {
    const { createRegistry } = await import("@/lib/runs");
    const order = createRegistry().resolve(["a11y", "visual", "performance"]).order.map((d) => d.id);
    expect(order.indexOf("a11y")).toBeGreaterThan(order.indexOf("performance"));
    expect(order.indexOf("a11y")).toBeGreaterThan(order.indexOf("visual"));
  });
});

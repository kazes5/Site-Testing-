// a11y: a page collector on discover. While the crawl has each page open it runs axe
// (WCAG A/AA, optionally AAA) and a keyboard pass: press Tab through the page and record
// which interactive elements get focus, whether the focus is visible, and whether it gets
// stuck. Pure analysis lives in src/lib/checks/a11y.ts.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "playwright";
import type { A11yData, A11yPage, A11yViolation } from "../results";
import { a11yFindings, analyzeTabSequence } from "../../checks/a11y";
import { redactUrl } from "../../safety/redact";
import type { ActionDefinition } from "../types";

export interface A11yOptions {
  includeAAA: boolean;
  keyboard: boolean;
  maxTabs: number;
}

const BASE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

// Installed as a string so no bundler helper (__name) leaks into the page.
const SELECTOR_HELPERS = `(() => {
  const sel = (el) => {
    if (!el || el === document.body || el === document.documentElement) return null;
    if (el.id && document.querySelectorAll('#' + CSS.escape(el.id)).length === 1) return '#' + CSS.escape(el.id);
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && parts.length < 4) {
      let part = cur.tagName.toLowerCase();
      const cls = Array.from(cur.classList).filter((c) => /^[a-zA-Z][\\w-]*$/.test(c)).slice(0, 2);
      if (cls.length) part += '.' + cls.join('.');
      const parent = cur.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
        if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(cur) + 1) + ')';
      }
      parts.unshift(part);
      cur = parent;
    }
    return parts.join(' > ');
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  window.__seA11y = {
    focusable() {
      const q = 'a[href], button, input:not([type=hidden]), select, textarea, [tabindex]:not([tabindex="-1"]), [role=button], [role=link], [onclick]';
      return Array.from(document.querySelectorAll(q)).filter((el) => !el.disabled && el.getAttribute('tabindex') !== '-1' && visible(el)).map(sel).filter(Boolean);
    },
    active() {
      const el = document.activeElement;
      if (!el || el === document.body || el.tagName === 'IFRAME') return { selector: null, focusVisible: false };
      const s = getComputedStyle(el);
      const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0;
      const outlineAuto = s.outlineStyle === 'auto';
      const shadow = s.boxShadow && s.boxShadow !== 'none';
      return { selector: sel(el), focusVisible: !!(outline || outlineAuto || shadow) };
    },
    reset() {
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      window.scrollTo(0, 0);
    },
  };
})()`;

async function keyboardPass(page: Page, maxTabs: number) {
  await page.evaluate(SELECTOR_HELPERS);
  await page.evaluate("window.__seA11y.reset()");
  const focusable = (await page.evaluate("window.__seA11y.focusable()")) as string[];
  const visited: { selector: string | null; focusVisible: boolean }[] = [];
  const presses = Math.min(maxTabs, focusable.length + 10);
  for (let i = 0; focusable.length && i < presses; i++) {
    await page.keyboard.press("Tab");
    visited.push((await page.evaluate("window.__seA11y.active()")) as { selector: string | null; focusVisible: boolean });
  }
  await page.evaluate("window.__seA11y.reset()");
  return analyzeTabSequence(Array.from(new Set(focusable)), visited);
}

export const a11yAction: ActionDefinition<A11yOptions, A11yData> = {
  id: "a11y",
  label: "Accessibility",
  description:
    "Runs axe accessibility rules (WCAG A and AA; AAA optional) on every mapped page during the crawl, and a keyboard pass: presses Tab through each page to find controls keyboard users can't reach, focus that isn't visible, and focus that gets stuck.",
  category: "Non-functional",
  kind: "page-collector",
  risk: "passive",
  dependsOn: ["discover"],
  defaultOptions: { includeAAA: false, keyboard: true, maxTabs: 60 },
  parseOptions(raw) {
    const o = { ...this.defaultOptions, ...((raw as object) ?? {}) } as A11yOptions;
    if (typeof o.includeAAA !== "boolean") throw new Error("includeAAA must be true or false");
    if (typeof o.keyboard !== "boolean") throw new Error("keyboard must be true or false");
    if (!Number.isInteger(o.maxTabs) || o.maxTabs < 1 || o.maxTabs > 300) throw new Error("maxTabs must be 1–300");
    return o;
  },

  collector(ctx, opts) {
    const tags = opts.includeAAA ? [...BASE_TAGS, "wcag2aaa"] : BASE_TAGS;
    const pages: A11yPage[] = [];
    return {
      async afterLoad(page, pc) {
        const entry: A11yPage = { pageId: pc.pageId, url: redactUrl(pc.url), violations: [], keyboard: null };
        try {
          const res = await new AxeBuilder({ page }).withTags(tags).analyze();
          entry.violations = res.violations.map(
            (v): A11yViolation => ({
              rule: v.id,
              impact: (v.impact ?? "minor") as A11yViolation["impact"],
              help: v.help,
              helpUrl: v.helpUrl,
              nodes: v.nodes.length,
              targets: v.nodes.slice(0, 5).map((n) => n.target.map(String).join(" ")),
            })
          );
          if (opts.keyboard) entry.keyboard = await keyboardPass(page, opts.maxTabs);
        } catch (err) {
          entry.error = (err instanceof Error ? err.message : String(err)).split("\n")[0].slice(0, 300);
          ctx.log("warn", `Accessibility check failed on ${entry.url}: ${entry.error}`);
        }
        pages.push(entry);
      },
      finalize() {
        for (const f of a11yFindings(pages)) ctx.finding(f);
        return { tags, pages };
      },
    };
  },

  summarize(d) {
    const rules = new Map<string, string>();
    for (const p of d.pages) for (const v of p.violations) rules.set(v.rule, v.impact);
    const w = { critical: 10, serious: 5, moderate: 2, minor: 1 } as Record<string, number>;
    const penalty = Array.from(rules.values()).reduce((s, i) => s + (w[i] ?? 1), 0);
    const kbIssues = d.pages.filter((p) => p.keyboard && (p.keyboard.unreachable.length || p.keyboard.trapped)).length;
    return {
      score: d.pages.length ? Math.max(0, 100 - penalty) : undefined,
      metrics: [
        { label: "Pages checked", value: d.pages.length },
        { label: "Rules failing", value: rules.size, tone: rules.size ? "bad" : "good" },
        { label: "Pages with keyboard issues", value: kbIssues, tone: kbIssues ? "warn" : "good" },
      ],
    };
  },
};

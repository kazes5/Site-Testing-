// Pure logic for the a11y action: keyboard-pass analysis and grouping axe/keyboard results
// into findings. The browser side lives in src/lib/actions/builtin/a11y.ts.
import type { A11yPage, A11yViolation, KeyboardResult } from "../actions/results";
import type { FindingInput, Severity } from "../actions/types";

const TRAP_REPEATS = 5;
const LIST_MAX = 10;

/**
 * `visited[i]` is what had focus after Tab press i (null = body, an iframe or outside the
 * document). An element counts as reached when it appears in `visited`; a trap is the same
 * element 5+ presses in a row while focusable elements remain unreached.
 */
export function analyzeTabSequence(focusableSelectors: string[], visited: { selector: string | null; focusVisible: boolean }[]): KeyboardResult {
  const focusable = new Set(focusableSelectors);
  const seen = new Set<string>();
  const noVisible: string[] = [];
  for (const v of visited) {
    if (!v.selector) continue;
    seen.add(v.selector);
    if (!v.focusVisible && !noVisible.includes(v.selector)) noVisible.push(v.selector);
  }
  const unreachable = focusableSelectors.filter((s) => !seen.has(s));
  let trapped: string | null = null;
  if (unreachable.length) {
    let run = 0;
    for (let i = 0; i < visited.length; i++) {
      const s = visited[i].selector;
      run = s && i > 0 && visited[i - 1].selector === s ? run + 1 : 1;
      if (s && run >= TRAP_REPEATS) {
        trapped = s;
        break;
      }
    }
  }
  return {
    focusable: focusable.size,
    reached: Array.from(seen).filter((s) => focusable.has(s)).length,
    unreachable: unreachable.slice(0, LIST_MAX),
    noVisibleFocus: noVisible.slice(0, LIST_MAX),
    trapped,
  };
}

const RANK: Record<Severity, number> = { critical: 4, serious: 3, moderate: 2, minor: 1, info: 0 };

function pagesList(pages: A11yPage[]): string {
  const shown = pages.slice(0, 5).map((p) => {
    try {
      return new URL(p.url).pathname;
    } catch {
      return p.url;
    }
  });
  return `${shown.join(", ")}${pages.length > 5 ? ` (+${pages.length - 5} more)` : ""}`;
}

const KEYBOARD_RULES = {
  "a11y:keyboard-unreachable": {
    severity: "serious" as Severity,
    title: "Interactive elements can't be reached with the keyboard",
    pick: (k: KeyboardResult) => k.unreachable,
    describe: (els: string[]) => `Pressing Tab never moved focus to: ${els.join(", ")}.`,
    recommendation:
      "Use real <button>/<a href> elements, or add tabindex=\"0\" plus Enter/Space key handlers to custom controls, so keyboard users can reach and use them.",
  },
  "a11y:focus-not-visible": {
    severity: "moderate" as Severity,
    title: "Keyboard focus is not visible",
    pick: (k: KeyboardResult) => k.noVisibleFocus,
    describe: (els: string[]) => `These elements show no outline, shadow or border change when focused: ${els.join(", ")}.`,
    recommendation: "Don't remove the focus outline (outline: none) without a clear replacement; style :focus-visible with a visible outline.",
  },
  "a11y:focus-trap": {
    severity: "serious" as Severity,
    title: "Keyboard focus gets stuck",
    pick: (k: KeyboardResult) => (k.trapped ? [k.trapped] : []),
    describe: (els: string[]) => `Focus stayed on ${els.join(", ")} while pressing Tab, so the rest of the page can't be reached.`,
    recommendation: "Let Tab and Shift+Tab move focus out of the element (and Esc close it, if it is a dialog).",
  },
};

/** One finding per axe rule and per keyboard rule, grouped across pages. */
export function a11yFindings(pages: A11yPage[]): FindingInput[] {
  const out: FindingInput[] = [];
  const byRule = new Map<string, { v: A11yViolation; pages: A11yPage[]; targets: string[] }>();
  for (const p of pages) {
    for (const v of p.violations) {
      const g = byRule.get(v.rule) ?? { v, pages: [], targets: [] };
      if (RANK[v.impact] > RANK[g.v.impact]) g.v = { ...g.v, impact: v.impact };
      g.pages.push(p);
      for (const t of v.targets) if (g.targets.length < 5 && !g.targets.includes(t)) g.targets.push(t);
      byRule.set(v.rule, g);
    }
  }
  for (const [rule, g] of byRule) {
    out.push({
      ruleId: `a11y:${rule}`,
      severity: g.v.impact,
      title: g.v.help,
      description: `${g.v.help}. Found on ${g.pages.length} page(s): ${pagesList(g.pages)}. Elements: ${g.targets.join(", ")}.`,
      recommendation: `See ${g.v.helpUrl} for how to fix it.`,
      helpUrl: g.v.helpUrl,
      url: g.pages[0].url,
      pageId: g.pages[0].pageId,
      locator: g.targets[0],
      occurrences: g.pages.length,
      evidence: { snippet: `Elements: ${g.targets.join(", ")}` },
    });
  }
  for (const [ruleId, r] of Object.entries(KEYBOARD_RULES)) {
    const hit = pages.filter((p) => p.keyboard && r.pick(p.keyboard).length);
    if (!hit.length) continue;
    const els = r.pick(hit[0].keyboard!);
    out.push({
      ruleId,
      severity: r.severity,
      title: r.title,
      description: `${r.describe(els)} Found on ${hit.length} page(s): ${pagesList(hit)}.`,
      recommendation: r.recommendation,
      url: hit[0].url,
      pageId: hit[0].pageId,
      locator: els[0],
      occurrences: hit.length,
    });
  }
  return out;
}

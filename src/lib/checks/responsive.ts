// Pure logic for the responsive action: device sizes, which browsers can run here, and
// turning the page × size × browser grid into findings.
import type { BrowserName, DeviceSize, ResponsiveCell } from "../actions/results";
import type { FindingInput } from "../actions/types";
import { redactUrl } from "../safety/redact";

export const DEVICES: DeviceSize[] = [
  { name: "phone", width: 390, height: 844 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "desktop", width: 1366, height: 768 },
];

const OVERFLOW_TOLERANCE_PX = 1;

/** Chromium always runs (it is the crawl browser); others only when installed. */
export function availableBrowsers(
  wanted: BrowserName[],
  exists: (b: BrowserName) => boolean
): { browsers: BrowserName[]; skipped: { browser: BrowserName; reason: string }[] } {
  const browsers: BrowserName[] = ["chromium"];
  const skipped: { browser: BrowserName; reason: string }[] = [];
  for (const b of wanted) {
    if (b === "chromium" || browsers.includes(b)) continue;
    if (exists(b)) browsers.push(b);
    else skipped.push({ browser: b, reason: `${b} is not installed (run: npx playwright install ${b})` });
  }
  return { browsers, skipped };
}

export function redactMessage(s: string): string {
  return s.replace(/https?:\/\/[^\s"'<>)]+/g, (u) => redactUrl(u)).split("\n")[0].slice(0, 300);
}

export function cellFromError(base: Omit<ResponsiveCell, "overflowPx" | "offenders" | "jsErrors" | "error">, err: unknown): ResponsiveCell {
  return { ...base, overflowPx: 0, offenders: [], jsErrors: [], error: redactMessage(err instanceof Error ? err.message : String(err)) };
}

const pathOf = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  } catch {
    return url;
  }
};
const deviceRank = (d: string) => DEVICES.findIndex((x) => x.name === d);

export function responsiveFindings(cells: ResponsiveCell[]): FindingInput[] {
  const out: FindingInput[] = [];
  const byPage = new Map<string, ResponsiveCell[]>();
  for (const c of cells) byPage.set(c.pageId, [...(byPage.get(c.pageId) ?? []), c]);

  for (const [pageId, pc] of byPage) {
    const ok = pc.filter((c) => !c.error);
    const over = ok.filter((c) => c.overflowPx > OVERFLOW_TOLERANCE_PX).sort((a, b) => deviceRank(a.device) - deviceRank(b.device));
    if (over.length) {
      const first = over[0];
      out.push({
        ruleId: "responsive:horizontal-overflow",
        severity: "moderate",
        title: "Page is wider than the screen",
        description: `${pathOf(first.url)} scrolls sideways: ${over.map((c) => `${c.device} ${c.browser} (+${c.overflowPx}px)`).join(", ")}.${first.offenders.length ? ` Widest elements: ${first.offenders.join(", ")}.` : ""}`,
        recommendation: "Let wide elements shrink (max-width: 100%, flexible widths instead of fixed px), wrap long words and tables, and test at 390px wide.",
        url: first.url,
        pageId,
        device: first.device,
        browser: first.browser,
        ...(first.offenders[0] ? { locator: first.offenders[0] } : {}),
        occurrences: 1,
        evidence: { value: first.overflowPx, ...(first.screenshot ? { screenshot: first.screenshot } : {}) },
      });
    }

    const browsers = Array.from(new Set(ok.map((c) => c.browser)));
    const withErrors = browsers.filter((b) => ok.some((c) => c.browser === b && c.jsErrors.length));
    if (withErrors.length && withErrors.length < browsers.length) {
      for (const b of withErrors) {
        const c = ok.find((x) => x.browser === b && x.jsErrors.length)!;
        out.push({
          ruleId: "responsive:browser-only-error",
          severity: "serious",
          title: `Script error only in ${b}`,
          description: `${pathOf(c.url)} throws errors in ${b} but not in ${browsers.filter((x) => !withErrors.includes(x)).join(", ")}: ${c.jsErrors.slice(0, 3).join(" | ")}`,
          recommendation: `Reproduce in ${b} and fix or polyfill the feature it lacks; check the browser support table for the APIs the script uses.`,
          url: c.url,
          pageId,
          browser: b,
          device: c.device,
          occurrences: 1,
          evidence: { snippet: c.jsErrors.join("\n") },
        });
      }
    }

    const failed = pc.filter((c) => c.error);
    if (failed.length) {
      const c = failed[0];
      out.push({
        ruleId: "responsive:load-failed",
        severity: "serious",
        title: "Page failed to load at some sizes or browsers",
        description: `${pathOf(c.url)} could not be opened in: ${failed.map((x) => `${x.device} ${x.browser}`).join(", ")}. First error: ${c.error}`,
        recommendation: "Open the page in that browser and size to see what fails; check for browser-specific redirects or errors.",
        url: c.url,
        pageId,
        browser: c.browser,
        device: c.device,
        occurrences: 1,
      });
    }
  }
  return out;
}

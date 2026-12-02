import { describe, expect, it } from "vitest";
import { DEVICES, availableBrowsers, cellFromError, responsiveFindings } from "@/lib/checks/responsive";
import type { ResponsiveCell } from "@/lib/actions/results";

const cell = (over: Partial<ResponsiveCell>): ResponsiveCell => ({ pageId: "p", url: "http://x/wide", browser: "chromium", device: "phone", overflowPx: 0, offenders: [], jsErrors: [], ...over });

describe("responsive", () => {
  it("DEVICES are phone 390×844, tablet 768×1024, desktop 1366×768", () => {
    expect(DEVICES).toEqual([
      { name: "phone", width: 390, height: 844 },
      { name: "tablet", width: 768, height: 1024 },
      { name: "desktop", width: 1366, height: 768 },
    ]);
  });

  it("keeps chromium, skips missing browsers with a reason", () => {
    const r = availableBrowsers(["chromium", "firefox", "webkit"], (b) => b === "chromium");
    expect(r.browsers).toEqual(["chromium"]);
    expect(r.skipped.map((s) => s.browser)).toEqual(["firefox", "webkit"]);
    expect(r.skipped[0].reason).toMatch(/npx playwright install firefox/);
  });

  it("keeps chromium even when not asked for or not detected", () => {
    expect(availableBrowsers(["webkit"], () => false).browsers).toEqual(["chromium"]);
  });

  it("one overflow finding per page, smallest device, ≤1px ignored", () => {
    const f = responsiveFindings([cell({ device: "phone", overflowPx: 610, offenders: ["div.wide"] }), cell({ device: "tablet", overflowPx: 232 }), cell({ device: "desktop", overflowPx: 1 })]);
    expect(f).toEqual([expect.objectContaining({ ruleId: "responsive:horizontal-overflow", severity: "moderate", device: "phone", occurrences: 1, locator: "div.wide" })]);
    expect(f[0].description).toMatch(/phone/);
    expect(f[0].description).toMatch(/tablet/);
    expect(f[0].description).not.toMatch(/desktop/);
  });

  it("errors in one browser only → browser-only-error with that browser", () => {
    const f = responsiveFindings([cell({ browser: "chromium" }), cell({ browser: "webkit", jsErrors: ["TypeError: x is undefined"] })]);
    expect(f).toEqual([expect.objectContaining({ ruleId: "responsive:browser-only-error", severity: "serious", browser: "webkit" })]);
  });

  it("errors in every browser are not browser-specific (smoke reports them)", () => {
    expect(responsiveFindings([cell({ browser: "chromium", jsErrors: ["e"] }), cell({ browser: "webkit", jsErrors: ["e"] })])).toEqual([]);
  });

  it("cellFromError keeps the cell and records a redacted message; load-failed finding", () => {
    const c = cellFromError({ pageId: "p", url: "http://x/a", browser: "firefox", device: "phone" }, new Error("net::ERR at http://x/a?token=1"));
    expect(c).toMatchObject({ overflowPx: 0, offenders: [], jsErrors: [] });
    expect(c.error).toBeTruthy();
    expect(c.error).not.toContain("token=1");
    expect(responsiveFindings([c])).toEqual([expect.objectContaining({ ruleId: "responsive:load-failed", severity: "serious", browser: "firefox", device: "phone" })]);
  });
});

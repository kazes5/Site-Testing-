// Shared E2E helpers for the Phase 3 theme toggle (system / light / dark in the top nav).
// Tolerant of the control's shape (TEST-PLAN §8): a <select> labelled "Theme", a radio group or
// button group labelled "Theme", a "Theme" menu button with menu items, or one cycling button.
import type { Page } from "@playwright/test";
import { expect } from "./helpers";

export type ThemeMode = "system" | "light" | "dark";
const NAME: Record<ThemeMode, RegExp> = { system: /^(use )?system|auto/i, light: /^light/i, dark: /^dark/i };

/** Light / dark app backgrounds (globals.css --paper). */
export const PAPER = { light: "rgb(246, 246, 243)", dark: "rgb(18, 20, 23)" };

export async function themeAttr(page: Page): Promise<string | null> {
  return page.evaluate(() => document.documentElement.getAttribute("data-theme"));
}

/** data-theme expected for a mode: system = no attribute (or "system"). */
export function matchesMode(attr: string | null, mode: ThemeMode): boolean {
  return mode === "system" ? attr === null || attr === "" || attr === "system" : attr === mode;
}

export async function chooseTheme(page: Page, mode: ThemeMode): Promise<void> {
  const select = page.getByRole("combobox", { name: /theme/i });
  if (await select.count()) {
    const texts = await select.first().locator("option").allTextContents();
    const index = texts.findIndex((t) => NAME[mode].test(t.trim()));
    expect(index, `option for ${mode} in ${texts.join(", ")}`).toBeGreaterThanOrEqual(0);
    await select.first().selectOption({ index });
  } else {
    const group = page.getByRole("radiogroup", { name: /theme/i }).or(page.getByRole("group", { name: /theme/i }));
    if (await group.count()) {
      const choice = group.first().getByRole("radio", { name: NAME[mode] }).or(group.first().getByRole("button", { name: NAME[mode] }));
      await choice.first().click();
    } else {
      const button = page.getByRole("button", { name: /theme/i }).first();
      await expect(button, "a theme control in the nav (select, radio group, menu or button named …theme…)").toBeVisible();
      await button.click();
      const item = page
        .getByRole("menuitemradio", { name: NAME[mode] })
        .or(page.getByRole("menuitem", { name: NAME[mode] }))
        .or(page.getByRole("option", { name: NAME[mode] }));
      if (await item.count()) await item.first().click();
      else {
        // a single cycling button: click until the mode is reached (system → light → dark …)
        for (let i = 0; i < 4 && !matchesMode(await themeAttr(page), mode); i++) await button.click();
      }
    }
  }
  await expect.poll(async () => matchesMode(await themeAttr(page), mode), { message: `data-theme for ${mode}` }).toBe(true);
}

/**
 * Records data-theme and the body background at the first animation frame that has a <body>
 * (i.e. before the first paint), and when <body> is first inserted. Install before page.goto.
 */
export async function installFirstPaintProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __themeProbe: Record<string, string | null | undefined> };
    w.__themeProbe = {};
    const mo = new MutationObserver(() => {
      if (document.body && w.__themeProbe.atBody === undefined) {
        w.__themeProbe.atBody = document.documentElement.getAttribute("data-theme");
        mo.disconnect();
      }
    });
    mo.observe(document, { childList: true, subtree: true });
    const frame = () => {
      if (!document.body) {
        requestAnimationFrame(frame);
        return;
      }
      w.__themeProbe.atFirstFrame = document.documentElement.getAttribute("data-theme");
      w.__themeProbe.bgAtFirstFrame = getComputedStyle(document.body).backgroundColor;
    };
    requestAnimationFrame(frame);
  });
}

export async function readProbe(page: Page): Promise<{ atBody?: string | null; atFirstFrame?: string | null; bgAtFirstFrame?: string }> {
  await expect.poll(() => page.evaluate(() => (window as any).__themeProbe?.atFirstFrame !== undefined)).toBe(true);
  return page.evaluate(() => (window as any).__themeProbe);
}

export async function bodyBackground(page: Page): Promise<string> {
  return page.evaluate(() => getComputedStyle(document.body).backgroundColor);
}

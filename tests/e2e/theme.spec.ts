// E2E (Phase 3): the system / light / dark theme toggle in the nav. It sets data-theme on <html>,
// is remembered across reloads and pages, is applied before first paint (no flash of the wrong
// theme), and keeps working when localStorage throws.
import { expect, test } from "./helpers";
import { bodyBackground, chooseTheme, installFirstPaintProbe, matchesMode, PAPER, readProbe, themeAttr } from "./theme";

test.describe.configure({ mode: "serial" });

test("dark chosen on a light system: remembered across reloads and pages, applied before first paint", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await installFirstPaintProbe(page);
  await page.goto("/");
  expect(matchesMode(await themeAttr(page), "system"), "default is system").toBe(true);
  expect(await bodyBackground(page)).toBe(PAPER.light);

  await chooseTheme(page, "dark");
  expect(await themeAttr(page)).toBe("dark");
  await expect.poll(() => bodyBackground(page)).toBe(PAPER.dark);

  for (const url of ["/", "/runs", "/settings"]) {
    await page.goto(url);
    const probe = await readProbe(page);
    expect(probe.atBody, `${url}: data-theme when <body> is inserted`).toBe("dark");
    expect(probe.atFirstFrame, `${url}: data-theme at the first frame`).toBe("dark");
    expect(probe.bgAtFirstFrame, `${url}: background at the first frame`).toBe(PAPER.dark);
    expect(await themeAttr(page)).toBe("dark");
  }
  await page.reload();
  expect((await readProbe(page)).bgAtFirstFrame).toBe(PAPER.dark);
});

test("light chosen on a dark system: no flash of dark on reload", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await installFirstPaintProbe(page);
  await page.goto("/runs");
  await chooseTheme(page, "system");
  await expect.poll(() => bodyBackground(page)).toBe(PAPER.dark); // system follows the OS
  await chooseTheme(page, "light");
  await expect.poll(() => bodyBackground(page)).toBe(PAPER.light);
  await page.reload();
  const probe = await readProbe(page);
  expect(probe.atFirstFrame).toBe("light");
  expect(probe.bgAtFirstFrame).toBe(PAPER.light);
});

test("system follows the OS setting live and is remembered", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await chooseTheme(page, "dark");
  await chooseTheme(page, "system");
  await page.reload();
  expect(matchesMode(await themeAttr(page), "system")).toBe(true);
  expect(await bodyBackground(page)).toBe(PAPER.light);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => bodyBackground(page)).toBe(PAPER.dark);
});

test("the toggle works and nothing breaks when localStorage throws", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
  });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  expect(matchesMode(await themeAttr(page), "system")).toBe(true);
  await chooseTheme(page, "dark");
  await expect.poll(() => bodyBackground(page)).toBe(PAPER.dark);
  // the page fixture fails the test on any console error or uncaught exception
});

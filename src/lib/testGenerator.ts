import fs from "fs";
import path from "path";
import { PagePlan, Sitemap, TestCase, TestPlan } from "./types";

function tsStringEscape(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/`/g, "\\`")
    .replace(/\$\{/g, "\\${");
}

// Best-effort translation of a human-readable step into a Playwright action,
// using the real locators captured during the crawl when we can find a match.
function stepToCode(step: string, pageId: string): string {
  const lower = step.toLowerCase();
  if (lower.startsWith("click")) {
    const label = step.match(/'([^']+)'|"([^"]+)"/)?.[0]?.replace(/['"]/g, "");
    // .first() because pages commonly repeat the same link/button text in nav, body,
    // and footer — Playwright's strict mode otherwise throws on the ambiguous match.
    return label
      ? `  await page.getByRole('button', { name: '${tsStringEscape(label)}' }).or(page.getByRole('link', { name: '${tsStringEscape(
          label
        )}' })).first().click();`
      : `  // TODO: manual locator needed — "${tsStringEscape(step)}"`;
  }
  if (lower.startsWith("fill")) {
    const field = step.match(/'([^']+)'|"([^"]+)"/)?.[0]?.replace(/['"]/g, "");
    return field
      ? `  await page.getByLabel('${tsStringEscape(field)}').or(page.getByPlaceholder('${tsStringEscape(
          field
        )}')).first().fill('test value');`
      : `  // TODO: manual locator needed — "${tsStringEscape(step)}"`;
  }
  return `  // Step: ${tsStringEscape(step)}`;
}

function testCaseToBlock(tc: TestCase, pageId: string): string {
  const lines = [`test('${tsStringEscape(tc.description)}', async ({ page }) => {`];
  for (const step of tc.steps) lines.push(stepToCode(step, pageId));

  if (tc.type === "visual") {
    lines.push(`  await expect(page).toHaveScreenshot('${pageId}.png', { fullPage: true });`);
  } else {
    lines.push(`  // Expected: ${tsStringEscape(tc.expectedResult)}`);
  }
  lines.push(`});`);
  return lines.map((l) => "  " + l).join("\n");
}

export function generateTestsForPage(
  pagePlan: PagePlan,
  url: string,
  outDir: string
): { filePath: string; testCount: number } {
  const included = pagePlan.components.flatMap((c) => c.testCases.filter((tc) => tc.included));

  // Each Playwright test run gets a fresh browser context with no stored consent, so the
  // cookie banner reappears on every single test's page load — this must dismiss it too,
  // not just the crawl. Path is computed relative to outDir rather than hardcoded, since
  // outDir isn't guaranteed to be exactly one level below the project root.
  const cookieBannerRelPath = path
    .relative(outDir, path.join(process.cwd(), "src", "lib", "cookieBanner"))
    .split(path.sep)
    .join("/");
  const cookieBannerImport = cookieBannerRelPath.startsWith(".") ? cookieBannerRelPath : `./${cookieBannerRelPath}`;

  const lines: string[] = [
    `import { test, expect } from '@playwright/test';`,
    `import { dismissCookieBanner } from '${cookieBannerImport}';`,
    ``,
    `// Auto-generated from the reviewed test plan for ${url}`,
    `// Edit the plan and regenerate rather than hand-editing this file.`,
    `test.describe('${tsStringEscape(pagePlan.pageId)}', () => {`,
    `  test.beforeEach(async ({ page }) => {`,
    `    await page.goto('${tsStringEscape(url)}');`,
    `    await dismissCookieBanner(page);`,
    `  });`,
    ``,
  ];

  for (const component of pagePlan.components) {
    const cases = component.testCases.filter((tc) => tc.included);
    if (cases.length === 0) continue;
    lines.push(`  // Component: ${tsStringEscape(component.name)}`);
    for (const tc of cases) {
      lines.push(testCaseToBlock(tc, pagePlan.pageId));
      lines.push("");
    }
  }

  lines.push(`});`);

  fs.mkdirSync(outDir, { recursive: true });
  const filePath = path.join(outDir, `${pagePlan.pageId}.spec.ts`);
  fs.writeFileSync(filePath, lines.join("\n"));
  return { filePath, testCount: included.length };
}

// Matches playwright.config.ts's snapshotPathTemplate: "{testDir}/{testFileName}-snapshots/{arg}{ext}".
function promoteScreenshotAsBaseline(pageId: string, screenshotPath: string, outDir: string) {
  const snapshotDir = path.join(outDir, `${pageId}.spec.ts-snapshots`);
  fs.mkdirSync(snapshotDir, { recursive: true });
  fs.copyFileSync(screenshotPath, path.join(snapshotDir, `${pageId}.png`));
}

export function generateAllTests(
  plan: TestPlan,
  sitemap: Sitemap,
  outDir: string
): { filePath: string; testCount: number }[] {
  const pageById = new Map(sitemap.pages.map((p) => [p.id, p]));
  return plan.pages
    .filter((pp) => pp.components.some((c) => c.testCases.some((tc) => tc.included)))
    .map((pp) => {
      const sitemapPage = pageById.get(pp.pageId);
      const hasVisualCase = pp.components.some((c) =>
        c.testCases.some((tc) => tc.included && tc.type === "visual")
      );
      if (hasVisualCase && sitemapPage) {
        promoteScreenshotAsBaseline(pp.pageId, sitemapPage.screenshotPath, outDir);
      }
      return generateTestsForPage(pp, sitemapPage?.url ?? pp.url, outDir);
    });
}

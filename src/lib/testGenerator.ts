import fs from "fs";
import path from "path";
import { PagePlan, Sitemap, TestCase, TestPlan } from "./types";

function tsStringEscape(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
}

// Best-effort translation of a human-readable step into a Playwright action,
// using the real locators captured during the crawl when we can find a match.
function stepToCode(step: string, pageId: string): string {
  const lower = step.toLowerCase();
  if (lower.startsWith("click")) {
    const label = step.match(/'([^']+)'|"([^"]+)"/)?.[0]?.replace(/['"]/g, "");
    return label
      ? `  await page.getByRole('button', { name: '${tsStringEscape(label)}' }).or(page.getByRole('link', { name: '${tsStringEscape(
          label
        )}' })).click();`
      : `  // TODO: manual locator needed — "${tsStringEscape(step)}"`;
  }
  if (lower.startsWith("fill")) {
    const field = step.match(/'([^']+)'|"([^"]+)"/)?.[0]?.replace(/['"]/g, "");
    return field
      ? `  await page.getByLabel('${tsStringEscape(field)}').or(page.getByPlaceholder('${tsStringEscape(
          field
        )}')).fill('test value');`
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
  const lines: string[] = [
    `import { test, expect } from '@playwright/test';`,
    ``,
    `// Auto-generated from the reviewed test plan for ${url}`,
    `// Edit the plan and regenerate rather than hand-editing this file.`,
    `test.describe('${tsStringEscape(pagePlan.pageId)}', () => {`,
    `  test.beforeEach(async ({ page }) => {`,
    `    await page.goto('${tsStringEscape(url)}');`,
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

export function generateAllTests(
  plan: TestPlan,
  sitemap: Sitemap,
  outDir: string
): { filePath: string; testCount: number }[] {
  const urlByPageId = new Map(sitemap.pages.map((p) => [p.id, p.url]));
  return plan.pages
    .filter((pp) => pp.components.some((c) => c.testCases.some((tc) => tc.included)))
    .map((pp) => generateTestsForPage(pp, urlByPageId.get(pp.pageId) ?? pp.url, outDir));
}

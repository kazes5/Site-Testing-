// Report specimen: renders the sample ReportModel (tests/fixtures/report/sampleReport.ts) with
// the real template (src/lib/report/template/ReportDocument.tsx + report.css) for both editions,
// then checks it.
//
//   npx tsx docs/ui/build-report-specimen.tsx            build + screenshots + PDF + axe
//   npx tsx docs/ui/build-report-specimen.tsx --no-shots build the HTML only
//
// Outputs (committed):
//   docs/ui/report-specimen-{client,technical}.html   self-contained (CSS inlined, images as data URIs)
//   docs/ui/report-specimen-{client,technical}.pdf    A4 via page.pdf(), the way the PDF export prints
//   docs/ui/screenshots/report-{edition}-{1400,390}.jpg       screen, full page
//   docs/ui/screenshots/report-{edition}-print.png            every PDF page as a contact sheet
//   docs/ui/report-specimen-axe.txt                    axe results (every rule tag, 1400 + 390, light + dark scheme)
//
// Screenshots inside the sample model are captured live from the fixture site's /qa/ pages and
// the site-map image is drawn with Cytoscape, so the specimen looks like a real run.
// This is the UI expert's preview, not the export pipeline: src/lib/report/render/html.ts (dev B)
// produces the real export from report.json in the same way.
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";
import { ReportDocument } from "../../src/lib/report/template/ReportDocument";
import type { Edition, ReportModel } from "../../src/lib/report/types";
import { SAMPLE_ASSETS, SAMPLE_EDGES, SAMPLE_PAGES, sampleReport } from "../../tests/fixtures/report/sampleReport";
import { startFixtureSite } from "../../tests/fixtures/site";

const ROOT = path.resolve(__dirname, "../..");
const OUT = path.join(ROOT, "docs/ui");
const SHOTS = path.join(OUT, "screenshots");
const CSS = fs.readFileSync(path.join(ROOT, "src/lib/report/template/report.css"), "utf8");
const EDITIONS: Edition[] = ["client", "technical"];
const noShots = process.argv.includes("--no-shots");

async function captureAssets(browser: Browser): Promise<Record<string, string>> {
  const site = await startFixtureSite();
  const out: Record<string, string> = {};
  try {
    // deviceScaleFactor 0.5: 1280×800 pages become 640×400 JPEGs (small, like the downscaled exports).
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 0.5 });
    const page = await ctx.newPage();
    for (const [file, target] of Object.entries(SAMPLE_ASSETS)) {
      if (target === "graph") continue;
      await page.goto(new URL(target.replace(/^\//, ""), site.url).href, { waitUntil: "load" });
      await page.waitForTimeout(150);
      const buf = await page.screenshot({ type: "jpeg", quality: 70 });
      out[file] = `data:image/jpeg;base64,${buf.toString("base64")}`;
    }
    await ctx.close();
  } finally {
    await site.close();
  }

  // Site-map image: Cytoscape in headless Chromium (what render/graphImage.ts does for real runs).
  const gctx = await browser.newContext({ viewport: { width: 1200, height: 640 }, deviceScaleFactor: 1 });
  const g = await gctx.newPage();
  await g.setContent(`<html><body style="margin:0;background:#ffffff"><div id="cy" style="width:1200px;height:640px"></div></body></html>`);
  await g.addScriptTag({ path: path.join(ROOT, "node_modules/cytoscape/dist/cytoscape.min.js") });
  await g.evaluate(
    ({ pages, edges }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const cy = (window as any).cytoscape({
        container: document.getElementById("cy"),
        elements: [
          ...pages.map((p) => ({ data: { id: p.pageId, label: `${p.path}\n${p.status}`, bad: p.status >= 400 ? 1 : 0 } })),
          ...edges.map(([s, t], i) => ({ data: { id: `e${i}`, source: s, target: t } })),
        ],
        style: [
          { selector: "node", style: { "background-color": "#1b1e24", label: "data(label)", "text-wrap": "wrap", "font-size": 13, "font-family": "monospace", color: "#1b1e24", "text-valign": "bottom", "text-margin-y": 6, width: 18, height: 18 } },
          { selector: "node[bad = 1]", style: { "background-color": "#b03a2e", shape: "diamond", width: 22, height: 22 } },
          { selector: "edge", style: { width: 1.5, "line-color": "#8a877f", "target-arrow-color": "#8a877f", "target-arrow-shape": "triangle", "curve-style": "bezier" } },
        ],
        layout: { name: "breadthfirst", directed: true, roots: ["p-0001"], spacingFactor: 1.05, padding: 40 },
      });
      cy.fit(undefined, 40);
    },
    { pages: SAMPLE_PAGES, edges: SAMPLE_EDGES }
  );
  const png = await g.locator("#cy").screenshot({ type: "png" });
  out["report/site-map.png"] = `data:image/png;base64,${png.toString("base64")}`;
  await gctx.close();
  return out;
}

function shell(model: ReportModel, edition: Edition, assets: Record<string, string>): string {
  const body = renderToStaticMarkup(
    createElement(ReportDocument, { model, edition, assetUrl: (p: string) => assets[p] ?? `data:,missing-${encodeURIComponent(p)}` })
  );
  const title = `Website report: ${model.run.host} (${edition} edition)`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${title}</title>
<style>
html, body { margin: 0; background: #e9e7e1; }
body { padding: 32px 16px; }
@media (max-width: 720px) { body { padding: 0; } .report-doc { border: 0; } }
@media print { html, body { background: #ffffff; } body { padding: 0; } }
${CSS}
</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
}

async function contactSheet(browser: Browser, pdfFile: string, outPng: string): Promise<number> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "report-pdf-"));
  execFileSync("pdftoppm", ["-r", "40", "-png", pdfFile, path.join(tmp, "p")]);
  const files = fs.readdirSync(tmp).filter((f) => f.endsWith(".png")).sort();
  const imgs = files.map((f) => `<figure><img src="data:image/png;base64,${fs.readFileSync(path.join(tmp, f)).toString("base64")}"><figcaption>${f.replace(/\D/g, "").replace(/^0+/, "")}</figcaption></figure>`);
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await page.setContent(
    `<html><body style="margin:0;padding:16px;background:#c9c6be;font:12px monospace"><div style="display:flex;flex-wrap:wrap;gap:12px">${imgs.join("")}</div><style>figure{margin:0;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.3)}figure img{display:block}figcaption{text-align:center;padding:2px;background:#eee}</style></body></html>`
  );
  await page.screenshot({ path: outPng, fullPage: true });
  await ctx.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  return files.length;
}

async function main() {
  const browser = await chromium.launch();
  const log: string[] = [];
  let violations = 0;
  try {
    const assets = await captureAssets(browser);
    for (const edition of EDITIONS) {
      const html = shell(sampleReport, edition, assets);
      const file = path.join(OUT, `report-specimen-${edition}.html`);
      fs.writeFileSync(file, html);
      console.log(`wrote ${path.relative(ROOT, file)} (${Math.round(html.length / 1024)} kB)`);
    }
    if (noShots) return;
    fs.mkdirSync(SHOTS, { recursive: true });

    for (const edition of EDITIONS) {
      const url = `file://${path.join(OUT, `report-specimen-${edition}.html`)}`;
      for (const width of [1400, 390]) {
        for (const scheme of ["light", "dark"] as const) {
          const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme });
          const page = await ctx.newPage();
          await page.goto(url, { waitUntil: "load" });
          const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          const axe = await new AxeBuilder({ page }).analyze(); // every rule, every level
          violations += axe.violations.length + (overflowX > 0 ? 1 : 0);
          log.push(`${edition} ${width}px ${scheme}: violations=${axe.violations.length} incomplete=${axe.incomplete.length} passes=${axe.passes.length} overflowX=${overflowX}`);
          for (const v of axe.violations) log.push(`  ${v.impact} ${v.id} ×${v.nodes.length}: ${v.nodes.slice(0, 5).map((n) => n.target.join(" ")).join(" ; ")}`);
          if (scheme === "light") await page.screenshot({ path: path.join(SHOTS, `report-${edition}-${width}.jpg`), fullPage: true, type: "jpeg", quality: 72 });
          await ctx.close();
        }
      }
      // Print: the way the PDF export does it (A4, margins, header/footer with host and page numbers).
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await page.goto(url, { waitUntil: "load" });
      const pdfFile = path.join(OUT, `report-specimen-${edition}.pdf`);
      await page.pdf({
        path: pdfFile,
        format: "A4",
        printBackground: true,
        margin: { top: "18mm", bottom: "18mm", left: "16mm", right: "16mm" },
        displayHeaderFooter: true,
        headerTemplate: `<div style="font:8px sans-serif;color:#555;width:100%;padding:0 16mm;display:flex;justify-content:space-between"><span>${sampleReport.run.host}</span><span>${edition} edition</span></div>`,
        footerTemplate: `<div style="font:8px sans-serif;color:#555;width:100%;padding:0 16mm;text-align:right">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>`,
      });
      await ctx.close();
      const pages = await contactSheet(browser, pdfFile, path.join(SHOTS, `report-${edition}-print.png`));
      log.push(`${edition} PDF: ${pages} A4 pages (${Math.round(fs.statSync(pdfFile).size / 1024)} kB)`);
    }
  } finally {
    await browser.close();
  }
  const text = `Report specimen check (${new Date().toISOString().slice(0, 10)}): axe-core, all rules and tags\n${log.join("\n")}\ntotal violations: ${violations}\n`;
  fs.writeFileSync(path.join(OUT, "report-specimen-axe.txt"), text);
  console.log(text);
  process.exit(violations ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

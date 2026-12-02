// OWNER: dev B (Phase 3).
import fs from "fs";
import path from "path";
import { createElement } from "react";
import { renderToStaticMarkup } from "./ssr";
import { ReportDocument } from "../template/ReportDocument";
import type { Edition, ReportModel } from "../types";
import { embedImages } from "./assets";

export const EDITION_LABEL: Record<Edition, string> = { client: "Client edition", technical: "Technical edition" };

/** template/report.css, read at render time (the Next server and the CLI both run from the project root). */
export function reportCss(): string {
  try {
    return fs.readFileSync(path.join(process.cwd(), "src", "lib", "report", "template", "report.css"), "utf-8");
  } catch {
    return "";
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Only data: URIs for images and inline styles: the file can never load anything, wherever it is opened. */
export const REPORT_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'";

const token = (i: number) => `__se_report_asset_${i}__`;

/** The template's markup with every assetUrl() call recorded (as a placeholder token). */
export function renderReportMarkup(model: ReportModel, edition: Edition): { markup: string; assets: string[] } {
  const assets: string[] = [];
  const index = new Map<string, number>();
  const assetUrl = (rel: string) => {
    let i = index.get(rel);
    if (i === undefined) {
      i = assets.length;
      assets.push(rel);
      index.set(rel, i);
    }
    return token(i);
  };
  const markup = renderToStaticMarkup(createElement(ReportDocument, { model, edition, assetUrl }));
  return { markup, assets };
}

/**
 * Self-contained HTML for one edition: renders template/ReportDocument with
 * react-dom/server, inlines template/report.css, embeds images as (downscaled) data URIs.
 */
export async function renderReportHtml(model: ReportModel, edition: Edition, opts: { runDir: string }): Promise<string> {
  const { markup, assets } = renderReportMarkup(model, edition);
  const images = await embedImages(opts.runDir, assets);
  const body = markup.replace(/__se_report_asset_(\d+)__/g, (_m, i: string) => images.get(assets[Number(i)]) ?? "");
  const css = reportCss().replace(/<\/style/gi, "<\\/style");
  const title = `${model.run.host} site report (${EDITION_LABEL[edition]})`;
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${REPORT_CSP}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="referrer" content="no-referrer">',
    `<meta name="generator" content="Site Explorer ${escapeHtml(model.toolVersion ?? "")}">`,
    `<title>${escapeHtml(title)}</title>`,
    "<style>html,body{margin:0;padding:0;background:#fff;color:#111}</style>",
    `<style>${css}</style>`,
    "</head>",
    "<body>",
    "<main>", // landmark for the exported file (the template's root is an <article>)
    body,
    "</main>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

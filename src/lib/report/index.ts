// Report orchestration (lead-owned): builds report.json when a run finishes and renders
// the other formats on demand, caching them next to report.json.
import fs from "fs";
import path from "path";
import { buildReport } from "./build";
import { renderGraphImage } from "./render/graphImage";
import type { ReportModel } from "./types";

export function reportDir(runDir: string): string {
  return path.join(runDir, "report");
}

export function readReport(runDir: string): ReportModel | null {
  const file = path.join(reportDir(runDir), "report.json");
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf-8")) : null;
}

/** Builds report.json (and the site-map image). Cached renders are removed so they are re-rendered from the new model. */
export async function generateReport(runDir: string): Promise<ReportModel> {
  const dir = reportDir(runDir);
  fs.mkdirSync(dir, { recursive: true });
  const graphImage = await renderGraphImage(runDir).catch(() => null);
  const model = await buildReport(runDir);
  if (graphImage && !model.siteMap.graphImage) model.siteMap.graphImage = graphImage;
  fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify(model, null, 2));
  for (const f of fs.readdirSync(dir)) {
    if (/^report-(client|technical)\.(html|pdf)$|^(findings|tests)\.csv$/.test(f)) fs.rmSync(path.join(dir, f));
  }
  return model;
}

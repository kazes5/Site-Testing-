// OWNER: UI expert (Phase 3). Placeholder until implemented.
// Server/client-agnostic React (no hooks, no browser APIs): rendered to static HTML for
// exports and directly inside the app at /runs/<id>/report. All styles live in report.css,
// scoped under .report-doc so they never leak into the app.
import type { Edition, ReportModel } from "../types";

export interface ReportDocumentProps {
  model: ReportModel;
  edition: Edition;
  /** Maps a run-relative file (screenshot, graph image) to a URL: a data URI in exports, /api/runs/<id>/files/… in the app. */
  assetUrl: (runRelativePath: string) => string;
}

export function ReportDocument({ model, edition }: ReportDocumentProps) {
  return (
    <article className="report-doc" data-edition={edition}>
      <h1>Site report: {model.run.host}</h1>
      <p>Template not implemented yet.</p>
    </article>
  );
}

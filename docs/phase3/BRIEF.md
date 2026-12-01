# Phase 3 team brief: the report

Read this first, then `docs/phase2/BRIEF.md` (setup, ports, git rules and conventions all
still apply), then `PLAN.md` (Status section, §11 Report, §6 safety, §17 Phase 2 log). The lead
owns this brief, the contracts and merging. Put questions and contract change requests in
your final report instead of changing a contract or another role's files.

## Goal of Phase 3

Every finished run produces a **detailed report** in two editions from one model:
- **Client edition:** plain language, no selectors, rule ids, requests or stack traces;
  scores, top issues, a prioritized action list, optional branding (client name, logo,
  "prepared by", intro).
- **Technical edition:** everything: rule ids, locators, evidence, per-page appendix.

Formats: in-app at `/runs/<id>/report`, self-contained **HTML**, **PDF** (A4), **JSON**
(`report.json`) and **CSV** (`findings.csv`, `tests.csv`). The report is built automatically
when a run finishes and can be regenerated.

**Exit criteria:** a Starter-tests run on the fixture `/qa/` section produces both editions
in all formats. The numbers match the action results, there are no secrets in any output,
the client edition contains no technical identifiers, the PDF has more than one page, and
axe reports no violations on the in-app report in both editions and both themes.

## Start here (worktree base)

Your worktree may have been created from an old commit. **Before reading anything**, run:

```bash
git merge --ff-only site-testing-main   # Phase 3 base: contracts, stubs and this brief
ln -s /home/user/site_explorer/node_modules node_modules
```

Check that `docs/phase3/BRIEF.md` and `src/lib/report/types.ts` exist. **Commit checkpoint
work often:** the account has a usage limit that can pause you mid-task, and anything
committed is safe.

## Contracts (read-only; lead-owned)

- `src/lib/report/types.ts`: `ReportModel` and everything in it, `Edition`, `ReportBranding`, `ReportFormat`.
- `src/lib/report/rules.ts`: the `RuleInfo` type and the `ruleInfo(id)` fallback. Dev A owns the `RULES` entries.
- `src/lib/report/index.ts`: `generateReport(runDir)` builds `report/report.json` (+ site-map image) and clears cached renders; `readReport(runDir)`.
- `src/lib/runs/index.ts`: `buildReportAfterRun` runs automatically when a run finishes (web server and CLI) and emits a `report_ready` event (with `error` on failure).
- New in other contracts: `test_result` and `report_ready` run events, `ActionResultResponse<T>`, `HeaderCheckPage.grades` (`HeaderGrade`), `PageRecord.finalUrl`.
- **Placeholders to replace** (keep the exported signatures): `src/lib/report/build.ts` (dev A),
  `src/lib/report/render/{html,pdf,csv,graphImage}.ts` (dev B),
  `src/lib/report/template/{ReportDocument.tsx,report.css}` (UI expert).

## Ownership

| Role | Owns |
|---|---|
| **Full-stack dev A — report model** | `src/lib/report/build.ts`, `src/lib/report/rules.ts` (entries), new files under `src/lib/report/model/**`, `tests/unit/report{Build,Rules,Scores,Narrative}*.test.ts` |
| **Full-stack dev B — rendering & API** | `src/lib/report/render/**`, `src/app/api/runs/[runId]/report/**`, header grades (`src/lib/actions/builtin/headers.ts`, `src/lib/checks/headers.ts`), `finalUrl` use in links (`src/lib/actions/builtin/links.ts`, `src/lib/checks/links.ts`), `tests/unit/{reportRender,reportApi,headers,links}*.test.ts` |
| **Frontend dev** | `src/app/runs/[runId]/report/**`, `src/app/runs/[runId]/page.tsx`, `src/components/**`, `tests/fixtures/results/**` |
| **UI expert** | `src/lib/report/template/**`, `tests/fixtures/report/**` (a realistic sample `ReportModel`), theme toggle (`src/app/layout.tsx`, `src/app/nav-links.tsx`, new `src/app/theme-toggle.tsx`), `src/app/globals.css`, `docs/ui/**` |
| **QA engineer** | `tests/acceptance/**`, `tests/e2e/**`, `docs/qa/**`, `vitest.acceptance.config.ts`, `playwright.e2e.config.ts` |

## Work by role

**Dev A: `buildReport(runDir)`**
- Inputs: `run.json`, `sitemap.json`, `graph.json`, every `actions/*/result.json`, `events.ndjson`
  (for `action_skipped_dangerous`) and `report/branding.json` when present.
- `summary.findingCounts` and `tests` must equal the sums over the action results.
- `topIssues`: at most 10, ranked by severity weight (critical 5, serious 3, moderate 2,
  minor 1, info 0) × pages affected.
- `scores`: per category, with the formula stated in `basis`; `null` when nothing in that category ran.
- `sections`: one per action in the run, in catalog order, with `method` text, metrics,
  grouped findings enriched from `RULES`, and visuals (e.g. the form-validation case matrix as
  a table, failure screenshots).
- `pages`: per-page appendix with forms and findings.
- `siteMap`: sources, not-crawled counts, dangerous links skipped.
- `methodology`: one text per action plus the known limits from PLAN §6.
- `productionNotice`: set when form submissions or intrusive tests ran against a production host.
- `narrative`: a template-written summary. Optionally AI-written through the existing
  provider in `src/lib/analyzer.ts` when a key is set, with `source: "ai"`. Never call
  the network in tests.
- **Rule catalog:** write a `RULES` entry for every rule id the current actions emit
  (`grep -rn 'ruleId' src/lib/actions src/lib/checks src/lib/forms src/lib/suite`).
- **Tests:** unit tests with hand-made run folders, plus one integration test that runs a
  Starter run on the fixture `/qa/` section and checks the model against the action results.

**Dev B: rendering + API + carry-overs**
- `renderReportHtml`: `react-dom/server` → `ReportDocument`, `report.css` inlined, images
  as data URIs, downscaled to keep the file reasonably small. No new packages: do it with
  Playwright (e.g. canvas resize), or by cropping to the first viewport. Self-contained:
  no external requests.
- `renderReportPdf`: A4, margins, header/footer with the host and page numbers.
- `renderFindingsCsv` / `renderTestsCsv`: RFC 4180 quoting, and formula injection neutralized
  (prefix cells that start with `= + - @` and tab/CR).
- `renderGraphImage`: Cytoscape, from `node_modules/cytoscape/dist/cytoscape.min.js`, in
  headless Chromium → `report/site-map.png`.
- **API:**
  - `GET /api/runs/<id>/report?format=json|html|pdf|csv-findings|csv-tests&edition=client|technical&download=1`.
    It generates `report.json` if it is missing, caches renders in `report/`, returns 409
    while the run isn't finished and 404 for an unknown run.
  - `POST /api/runs/<id>/report` regenerates and returns `{ generatedAt }`.
  - `GET/PUT /api/runs/<id>/report/branding` uses zod: text fields at most 200 characters
    (intro 1,000), and the logo must be a PNG or JPEG data URL of at most 200 kB (reject SVG).
    PUT regenerates the report.
- **Carry-overs:** `grades` in the `headers` action, and `links` using `PageRecord.finalUrl`
  to skip the HEAD probe for crawled pages that didn't redirect.
- If importing `react-dom/server` in a route handler fails under Next 14, render in a
  helper that the route calls, and say what you did.

**UI expert: report template + theme toggle**
- `ReportDocument` is plain React (no hooks, no browser APIs).
  - **Content:** cover (branding on the client edition), executive summary (score dials as
    inline SVG, severity bar, test totals, top issues, narrative labelled "AI-written" when
    `source` is "ai"), production notice, site map (image + table), one section per action,
    per-page appendix (technical edition), methodology & limits.
  - **Client edition:** must not render rule ids, locators, requests or stack traces at all.
    Leave them out of the markup; don't hide them with CSS.
- `report.css`: every rule scoped under `.report-doc`, with its own light "paper" palette
  (the report stays light in the dark app theme). Print CSS for A4: page breaks before major
  sections, no breaks inside table rows, readable at 100% and when printed. WCAG AA contrast,
  and severity never shown by colour alone.
- A realistic sample model in `tests/fixtures/report/sampleReport.ts` (both editions, all
  section types) for your own development and for others after the merge. Add a preview
  script that renders it to `docs/ui/report-specimen.html` for both editions, with screenshots.
- **Theme toggle** in the nav: system / light / dark, sets `data-theme` on `<html>`,
  remembered in `localStorage` (wrap every access in try/catch), and applied before first
  paint (small inline script in the layout head) so there's no flash.

**Frontend: in-app report page**
- `/runs/<id>/report`:
  - edition switch (client/technical, kept in the URL)
  - renders `ReportDocument` with `assetUrl` → `/api/runs/<id>/files/<path>`
  - download buttons (HTML and PDF per edition, JSON, both CSVs) and Regenerate
  - branding form (client name, prepared by, intro, logo upload ≤ 200 kB PNG/JPEG with preview)
  - loading / not-finished / failed (`report_ready.error`) states
- **Dashboard:** a "Report" button when the report is ready; react to `report_ready` events.
- **Carry-overs:**
  - `HeadersView` uses `grades` when present (keep the UI guess as a fallback).
  - `FindingsTable` group titles use `ruleInfo(ruleId).title` instead of names derived from rule ids.
  - Results fetching uses `ActionResultResponse<T>`.
- Build against the stub template and your own sample until the merge. Screenshots are
  covered by QA's e2e run after the merge.

**QA: report acceptance + e2e**
- **Acceptance:**
  - `report_ready` fires after a run.
  - Model consistency with the action results: finding counts, test totals, at most 10 top issues in order, one section per action, appendix counts.
  - The client edition HTML/PDF text contains no rule ids, `role=` / CSS locators or request lines; the technical edition does.
  - No secrets in any format: cookie value `abc123`, password values, auth headers.
  - The PDF starts with `%PDF`, has more than one page, and contains the host.
  - CSV parsing and formula-injection neutralization.
  - Branding round trip appears on the client cover; an SVG logo and oversized fields are rejected.
  - Regenerate after a resume; API 404/409.
- **e2e:**
  - open the report from the dashboard, switch editions, download every format
  - the branding form
  - axe (0 violations of any level) on the report page in both editions × both themes × 1400px and 390px
  - the theme toggle persists across reloads with no flash of the wrong theme
- Update `TEST-PLAN.md` and `BASELINE.md`. Write the tests from the contracts now; most will
  only pass after the merge. Record the pre-merge baseline.

## Definition of done (every role)

1. `npx tsc --noEmit` is clean and `npx vitest run` is green; your own suites run.
2. Your work is committed in your worktree (attribution lines as in the Phase 2 brief). Never push.
3. Final report (your last message):
   - branch and worktree path, and your commits
   - what you built and how you verified it (commands and results)
   - anything unfinished, contract change requests, and merge notes for the lead

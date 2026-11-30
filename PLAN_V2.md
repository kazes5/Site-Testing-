# Site Explorer v2: Action Runner & Reports Plan

> **Status:** proposal, nothing built yet. This builds on the v1 pipeline described in
> `PLAN.md` (Explore → Analyze → Review → Generate tests → Run tests). That pipeline works
> and is kept. v2 wraps it in a general **"pick actions, run, watch, report"** model.

## 1. Goal

A user enters a URL, **chooses which actions to run** from a catalog, **watches live
progress** for every action, **browses the results** per action, and **gets a detailed
report** (HTML in the app, plus PDF, JSON and CSV exports) covering everything that ran.

### What changes from v1

| v1 today | v2 |
|---|---|
| One fixed linear flow, driven step by step from one page (`src/app/page.tsx`, 401 lines of local state) | User picks any set of actions; dependencies are resolved for them |
| The crawl runs *inside* the SSE HTTP request, so closing the tab kills the job | Runs are background jobs; the UI attaches to and detaches from them |
| Progress is only streamed for Explore | Every action reports progress through one event model |
| State lives in React memory; a refresh loses it | Run state, events and results are on disk; a refresh replays them |
| `generated-tests/` and `data/last-run-results.json` are shared by all runs | Everything is scoped per run under `data/runs/<runId>/` |
| No report | Consolidated report: executive summary, per-action sections, per-page appendix, exports |
| No run history | `/runs` lists past runs; any run can be reopened, re-run or deleted |

### Guiding principles (kept from v1, plus new ones)
1. **Inspectable:** every action writes plain JSON to its own folder.
2. **One page visit, many checks:** per-page audits hook into the crawl instead of each
   reloading every page.
3. **One findings model:** every audit action emits the same `Finding` shape, so filtering,
   severity roll-ups and the report are generic and don't need code per action.
4. **Human in the loop where it matters:** the AI test plan still pauses for review before
   tests are generated.

---

## 2. Action catalog

> ⚠️ **The "above list" of actions you mentioned didn't come through in this session.**
> The catalog below has the 5 existing v1 stages plus the audits that fit the crawl data
> we already capture. The architecture doesn't depend on which actions are in it: each
> action is one module registered in one list, so the catalog can be swapped for your list.

Each action has a **kind**:
- **foundation**: produces the data other actions consume (the crawl)
- **page collector**: runs during the crawl, on each page while it's loaded (no extra navigation)
- **site action**: runs after the crawl, over the whole site or the crawl output
- **gate**: pauses the run for user input

| # | Action | Kind | Depends on | Needs | Output | Status |
|---|---|---|---|---|---|---|
| A1 | **Site map / crawl** | foundation | none | browser | `sitemap.json`, screenshots, page tree | exists (v1 stage 1) |
| A2 | **Broken links & redirects** | page collector + site | A1 | HTTP | 4xx/5xx links, redirect chains, optional external links | new |
| A3 | **Console & network errors** | page collector | A1 | browser | JS errors, failed requests, 4xx/5xx assets, mixed content | new |
| A4 | **SEO & metadata** | page collector + site | A1 | none | title/description length, h1 count, canonical, OG/Twitter tags, `robots.txt`, `sitemap.xml`, missing image alt, duplicate titles | new |
| A5 | **Accessibility (WCAG)** | page collector | A1 | `@axe-core/playwright` | axe violations by impact, with selectors and help links | new |
| A6 | **Performance** | page collector | A1 | browser | TTFB, DOMContentLoaded, load, LCP, CLS, page weight, request count, largest assets | new |
| A7 | **Responsive screenshots** | site | A1 | browser | mobile / tablet / desktop captures per page, plus horizontal overflow detection | new |
| A8 | **Security headers** | page collector | A1 | none | CSP, HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, cookie flags | new |
| A9 | **AI test plan** | site | A1 | LLM | `test-plan.json` | exists (v1 stage 2) |
| A10 | **Review test plan** | gate | A9 | user | approved plan | exists (v1 stage 3) |
| A11 | **Generate Playwright tests** | site | A10 | none | per-run `generated-tests/*.spec.ts` | exists (v1 stage 4) |
| A12 | **Run tests** | site | A11 | browser | `TestResult[]` | exists (v1 stage 5) |

**Presets** in the UI (one click fills the checklist):
- *Quick health check*: A1, A2, A3, A4
- *Full audit*: A1–A8
- *Test generation*: A1, A9–A12
- *Everything*: all of them

If you select an action, its prerequisites are added automatically. They show as ticked
and locked, with a "required by X" tooltip.

---

## 3. Architecture

```
 Browser (Next.js UI)                     Next.js server (one Node process)
 ┌──────────────────────┐   POST /api/runs        ┌───────────────────────────────┐
 │ New Run              │────────────────────────►│ RunManager (singleton)         │
 │  URL + action picker │                         │  - queue (1 active run)        │
 │  + options/presets   │                         │  - resolves action DAG         │
 ├──────────────────────┤   SSE /events?since=N   │  - runs actions in order       │
 │ Run dashboard        │◄────────────────────────│  - AbortController per run     │
 │  progress per action │                         └──────────┬────────────────────┘
 │  live log, sitemap   │   POST cancel/retry/review         │ emits RunEvent
 ├──────────────────────┤────────────────────────►┌──────────▼────────────────────┐
 │ Results tabs         │                         │ EventLog: events.ndjson        │
 │ Report + exports     │◄── GET report?format=   │ (append-only, replayable)      │
 └──────────────────────┘                         └──────────┬────────────────────┘
                                                             │
          ┌──────────────────────────────────────────────────┼─────────────────────┐
          ▼                         ▼                         ▼                     ▼
   Crawler + page collectors   Site actions             LLM analyzer        Playwright test runner
   (Playwright, headful/less)  (links, responsive…)     (Anthropic/OpenRouter)  (child process)
          │                         │                         │                     │
          └──────────── data/runs/<runId>/actions/<actionId>/result.json ──────────┘
                                         │
                                 ReportBuilder → report.json → HTML / PDF / CSV
```

It stays one Next.js app with no separate server, DB or queue service, as in v1. A
module-level singleton stored on `globalThis` holds the RunManager, so it survives dev hot
reloads. That works because this is a local, single-user tool (see open questions).

### 3.1 Run lifecycle

```
queued → running → (awaiting_input ⇄ running) → completed | completed_with_errors | failed | cancelled
```
Each action has its own state: `pending → running → succeeded | failed | skipped | cancelled`,
plus `awaiting_input` for gates. A failed action marks the actions that depend on it as
`skipped (dependency failed)`. Actions that don't depend on it keep running. For example,
if the a11y collector throws, SEO results are still produced.

### 3.2 Execution order
1. Topologically sort the selected actions plus their prerequisites.
2. **Crawl phase:** run A1 with the chosen page collectors attached (A2–A6, A8 page parts).
3. **Site phase:** run site actions in topological order (A2 site part, A4 site part, A7, A9…).
   They run one after another in v2.0. Independent actions that don't use the browser
   (e.g. external link checks, LLM calls) can run in parallel later.
4. **Gate:** A10 sets the run to `awaiting_input`. The user edits and approves the plan in
   the dashboard, then the run resumes with A11 and A12.
5. **Report:** always the last step. It builds `report.json` from all action results.

---

## 4. Core interfaces (`src/lib/actions/`)

```ts
type ActionId = "crawl" | "links" | "console" | "seo" | "a11y" | "perf"
  | "responsive" | "security" | "ai-plan" | "review" | "generate-tests" | "run-tests";

interface ActionDefinition<Options = unknown, Result = unknown> {
  id: ActionId;
  label: string;
  description: string;            // shown in the picker
  category: "Discovery" | "Quality" | "Accessibility" | "Performance" | "SEO" | "Security" | "Testing";
  kind: "foundation" | "page-collector" | "site" | "gate";
  dependsOn: ActionId[];
  requires?: ("browser" | "llm" | "network")[];  // UI warns, e.g. "LLM key not configured"
  defaultOptions: Options;
  optionsSchema: OptionField[];   // drives the auto-generated options form in the picker
  estimate?(ctx: EstimateContext, opts: Options): { seconds?: number; llmCalls?: number };

  // page collectors only: called for each page while the crawler has it loaded
  collector?(opts: Options): PageCollector;
  // site actions / gates
  run?(ctx: ActionContext, opts: Options): Promise<Result>;

  summarize(result: Result): ActionSummary;   // for the dashboard + exec summary
}

interface PageCollector {
  beforeNavigate?(page: Page, ctx: PageContext): Promise<void>; // attach console/network listeners
  afterLoad(page: Page, ctx: PageContext): Promise<void>;       // run axe, read metrics, meta
  finalize(): Promise<unknown>;                                 // returns the action's result
}

interface ActionContext {
  runId: string; runDir: string; actionDir: string; seedUrl: string;
  signal: AbortSignal;                       // cancel support, checked between pages/steps
  emit(e: ActionEventPayload): void;         // progress, log, finding
  artifact<T>(id: ActionId): T;              // read another action's result
  browser(): Promise<BrowserContext>;        // shared, lazily launched, headful/headless per run option
}

interface ActionSummary {
  status: "succeeded" | "failed" | "skipped";
  score?: number;                            // 0–100 where it makes sense (a11y, SEO, perf)
  metrics: { label: string; value: string | number; tone?: "good" | "warn" | "bad" }[];
  findingCounts: Record<Severity, number>;
}
```

### 4.1 Unified finding model

```ts
type Severity = "critical" | "serious" | "moderate" | "minor" | "info";

interface Finding {
  id: string;                 // stable hash(actionId, ruleId, url, selector): used for run-to-run diffs later
  actionId: ActionId;
  ruleId: string;             // "broken-link", "axe:color-contrast", "seo:missing-meta-description"
  severity: Severity;
  title: string;
  description: string;
  recommendation: string;
  helpUrl?: string;
  pageId?: string; url?: string;
  selector?: string;          // element locator, if any
  evidence?: { snippet?: string; screenshot?: string; value?: string | number };
  occurrences?: number;       // when grouped (same issue on N elements)
}
```
Every audit action writes `actions/<id>/result.json` = `{ summary, findings, data }`.
`data` holds action-specific detail (e.g. perf metrics per page) for the custom results
view. `findings` is what powers the generic findings table and the report.

### 4.2 Run events (one SSE stream per run)

```ts
type RunEvent = { seq: number; ts: string } & (
  | { type: "run_status"; status: RunStatus }
  | { type: "action_status"; actionId: ActionId; status: ActionStatus; error?: string }
  | { type: "action_progress"; actionId: ActionId; done: number; total?: number; message?: string }
  | { type: "page_found" | "page_captured" | "cookie_banner_dismissed"; ... }   // v1 events kept
  | { type: "finding"; finding: Finding }                // live issue feed
  | { type: "log"; level: "info" | "warn" | "error"; actionId?: ActionId; message: string }
  | { type: "awaiting_input"; actionId: ActionId }
  | { type: "action_summary"; actionId: ActionId; summary: ActionSummary }
  | { type: "report_ready" }
);
```
Every event is appended to `events.ndjson` before it is broadcast.
`GET /api/runs/:id/events?since=<seq>` replays the file from `since`, then tails live
events. A refresh, a second tab or a reconnect therefore catches up exactly.

**Overall progress** is a weighted sum: each action gets a weight (crawl and AI plan are
heavy, SEO site-checks are light) times its `done/total`. ETA comes from the per-page time
measured so far.

---

## 5. Storage layout (per run, no shared folders)

```
data/runs/<runId>/
  run.json                 # url, selected actions + options, statuses, timings, versions
  events.ndjson            # full event log (replayable)
  sitemap.json             # A1 (unchanged schema from v1)
  screenshots/<pageId>.png # A1
  actions/
    links/result.json
    console/result.json
    seo/result.json
    a11y/result.json
    perf/result.json
    responsive/result.json  + responsive/<pageId>-<device>.png
    security/result.json
    ai-plan/test-plan.json
    generate-tests/specs/*.spec.ts  (+ -snapshots/ baselines)
    run-tests/report.json  + run-tests/test-results/ (failure screenshots, traces)
  report/
    report.json            # aggregated model (source of truth for every format)
    report.html            # self-contained, images inlined, so it can be emailed
    report.pdf
    findings.csv
```
**Fix carried in from v1:** `playwright.config.ts` is hard-wired to `./generated-tests` and
`data/last-run-results.json`. A11 and A12 will instead call `npx playwright test` with a
per-run `testDir`, output directory and JSON reporter path, passed through env vars read
by the config (e.g. `SE_TEST_DIR`, `PLAYWRIGHT_JSON_OUTPUT_NAME`). Then two runs can never
mix specs, and old results stay viewable.

---

## 6. API

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/actions` | Catalog for the picker: id, label, description, category, deps, options schema, `available` (e.g. false when no LLM key) |
| POST | `/api/runs` | `{ url, actions: [{ id, options }], settings: { headless, maxPages, maxDepth, include/exclude, delayMs, respectRobots } }` → `{ runId }`. Validates with zod, resolves the DAG, queues the run |
| GET | `/api/runs` | History: id, url, startedAt, duration, actions, status, headline scores |
| GET | `/api/runs/:id` | `run.json` (current state snapshot) |
| GET | `/api/runs/:id/events?since=N` | SSE with replay |
| POST | `/api/runs/:id/cancel` | Abort: closes the browser, marks the remaining actions `cancelled` |
| POST | `/api/runs/:id/actions/:actionId/retry` | Re-run one failed action (and the ones after it) |
| POST | `/api/runs/:id/review` | Submit the edited test plan; resumes the run past the gate |
| POST | `/api/runs/:id/rerun` | New run with the same URL and config |
| DELETE | `/api/runs/:id` | Delete the run folder |
| GET | `/api/runs/:id/actions/:actionId` | That action's `result.json` |
| GET | `/api/runs/:id/files/[...path]` | Screenshots and other assets, **resolved relative to the run dir** |
| GET | `/api/runs/:id/report?format=html\|pdf\|json\|csv&download=1` | Report exports |

The current `/api/explore`, `/api/analyze`, `/api/generate-tests` and `/api/run-tests` are
removed once their logic lives in actions (phase 1). `/api/screenshot?path=<absolute path>`
is replaced by the run-scoped files route. That also fixes a weakness in its current
`startsWith(root)` check: a sibling folder such as `data/runs-x` would pass it.

---

## 7. UI

Routes (App Router), with the current single `page.tsx` split into components:

### 7.1 `/` — New run
- URL field. It's validated (http/https only) and normalized, and shows a "will redirect to…" hint after a HEAD check.
- **Action picker:** cards grouped by category, each with a checkbox, description, the
  "needs" badges (🌐 browser, 🤖 LLM, 👤 review), and a ⚙ expander for that action's
  options (e.g. a11y: WCAG level A/AA/AAA; links: check external links on/off,
  concurrency; responsive: which devices; perf: throttling on/off).
- **Preset** buttons above the picker.
- **Global crawl settings:** max pages, max depth, include/exclude patterns, politeness
  delay, respect robots.txt, visible browser vs headless.
- **Summary bar:** "7 actions · ~15 pages · est. 3–4 min · ~15 LLM calls". Then **Start run**.

### 7.2 `/runs/:id` — Run dashboard (live, then results)
- **Header:** URL, status pill, elapsed time / ETA, overall progress bar, Cancel / Re-run / Open report buttons.
- **Action timeline (left rail):** one row per action with a status icon, a progress bar
  ("12/15 pages"), duration, and its headline metric once done (e.g. "A11y 82 · 14 issues").
  Click a row to open its tab.
- **Main area, tabs:**
  - *Overview:* live sitemap tree (v1's live list, upgraded to a tree by depth), screenshot
    thumbnails, and a live "issues found" feed of `finding` events.
  - *One tab per action:* a generic findings table (sort/filter by severity, page, rule,
    with a search box), plus a custom view for that action. Examples: the perf metrics
    table with good/needs-improvement/poor colouring, the responsive screenshot grid, the
    broken-link list with "found on" pages, and the existing test plan editor (review gate)
    and test results drill-down from v1.
  - *Log:* raw event/log stream, filterable by action and level.
- **Review gate:** when the run reaches A10, a banner says "Test plan ready for review"
  and opens the existing editable plan table, now with an *Approve & continue* button.

### 7.3 `/runs` — History
A table of past runs (URL, date, actions, status, scores) with open, re-run, delete and
download-report actions. Filterable by domain.

### 7.4 `/runs/:id/report` — Report view
The same layout as the exported HTML, rendered in the app with print CSS. It has
Download PDF / HTML / JSON / CSV buttons.

The design pass from v1's open step 8 happens here. It uses one small CSS-variables theme
with light and dark modes and no component kit. Charts are inline SVG (score dials,
severity bars), so no chart library is needed.

---

## 8. Report

### 8.1 Content (built from `report.json`)
1. **Cover / run metadata:** URL (and the resolved URL after redirects), date, duration,
   actions run with their options, crawl settings, tool version, and pages crawled/failed.
2. **Executive summary:** score dials per scored action, total findings by severity, the
   **top 10 issues** ranked by severity × pages affected, and a 3–5 sentence plain-English
   summary. The summary is generated from the data with a template. It can optionally be
   written by the LLM when a key is set, and is marked as AI-written when it is.
3. **Site map:** a page tree, plus a table of URL, title, status, depth, issue count and a
   thumbnail.
4. **One section per executed action:** what it checks (method), key metrics, findings
   grouped by rule with affected pages and recommendations, and action-specific visuals
   (the perf table, the responsive grid, test pass/fail with failure screenshots).
   Actions that were not selected don't appear. Failed or skipped actions appear with the
   reason.
5. **Per-page appendix:** each page with its screenshot and every finding on it, across all actions.
6. **Methodology & limitations:** crawl scope, live-site caveats (carousels, A/B tests),
   automated a11y covering ~30–40% of WCAG, and the known limitations from `PLAN.md`.

### 8.2 Formats
- **HTML:** a server-rendered React template turned into a single self-contained file
  (`renderToStaticMarkup`, CSS inlined, screenshots as downscaled JPEG data URIs).
- **PDF:** the HTML loaded in the Playwright Chromium we already ship, saved with
  `page.pdf()` (A4, header/footer with URL and page numbers). No new dependency.
- **JSON:** `report.json` as is, for machines and CI.
- **CSV:** `findings.csv`, one row per finding, for spreadsheets and issue trackers.

The report is regenerated whenever an action is retried, so it always matches the current results.

---

## 9. Implementation of the new actions (brief)

- **A2 Links:** the collector records every `<a href>` per page plus the main document's
  status and redirect chain (`response.request().redirectedFrom()`). The site phase dedupes
  all link targets and checks the ones that weren't crawled with `fetch` HEAD (falling back
  to GET), concurrency 5, timeout 10s, cache per URL. External links are optional and off
  by default. Findings: broken (4xx/5xx/DNS), redirect chain > 1 hop, http→https downgrade.
- **A3 Console/network:** `page.on("console" | "pageerror" | "requestfailed" | "response")`
  attached in `beforeNavigate` and detached after capture. Findings are grouped by message
  across pages.
- **A4 SEO:** a DOM read in `afterLoad` (title, meta, headings, canonical, OG, lang, img
  alt, noindex). The site phase fetches `robots.txt` and `sitemap.xml`, detects duplicate
  titles and descriptions across pages, and compares the crawled set against sitemap.xml
  (orphans / missing).
- **A5 Accessibility:** `new AxeBuilder({ page }).withTags(levelTags).analyze()` in
  `afterLoad`. It maps axe `impact` to `Severity` and groups nodes into occurrences. The
  score is weighted by impact.
- **A6 Performance:** `PerformanceObserver` for LCP/CLS, injected with `addInitScript`
  before navigation, plus `performance.getEntriesByType("navigation"|"resource")`. Scores
  use Core Web Vitals thresholds. Lighthouse integration is a later option (heavier,
  separate Chrome).
- **A7 Responsive:** after the crawl, reopen each page in contexts using Playwright device
  descriptors (iPhone 13, iPad, 1440 px desktop), take screenshots, and detect horizontal
  overflow (`scrollWidth > innerWidth`). It can be capped to N pages.
- **A8 Security headers:** inspect the main document's response headers and `Set-Cookie`
  flags. Pure analysis, no extra requests.

New dependencies: `@axe-core/playwright` (A5), `zod` (request and LLM-output validation),
and `vitest` (dev, unit tests). Nothing else is needed.

---

## 10. Build phases

Each phase ends in a working app that can be demoed. The order puts the refactor first, so
new actions slot in without reworking anything.

**Phase 0: Foundation (no visible behaviour change)**
1. `RunManager`, `EventLog` (ndjson + replay), `run.json` persistence, the action registry and DAG resolver.
2. `PageCollector` hooks in `crawler.ts` (the crawl loop calls `beforeNavigate`/`afterLoad` on the attached collectors), plus an `AbortSignal` check between pages.
3. Per-run Playwright test dir and reporter output (config driven by env).
4. Run-scoped files route; remove `/api/screenshot`.
5. Delete the stale `src/PLAN.md` duplicate.

**Phase 1: Port v1 stages to actions + new run flow**
1. Wrap crawl, ai-plan, review (gate), generate-tests and run-tests as `ActionDefinition`s.
2. `/api/actions`, `/api/runs` (POST/GET), `/api/runs/:id/events`, cancel, review.
3. New Run page (picker with the 5 existing actions, options, presets) and run dashboard
   (timeline, overview, plan editor, test results). Split `page.tsx` into components.
4. `/runs` history.
   ✅ *Exit:* everything v1 does, but chosen from a checklist, refresh-safe, cancellable, with history.

**Phase 2: Audit actions**
1. Findings model, generic findings table component, live findings feed.
2. A3 Console/network and A4 SEO (cheapest, and they prove out the collector pattern).
3. A2 Links, A8 Security headers.
4. A5 Accessibility (axe), A6 Performance.
5. A7 Responsive screenshots.
   ✅ *Exit:* the "Full audit" preset runs end to end against a real site.

**Phase 3: Report**
1. `ReportBuilder` → `report.json` (scores, top issues, per-page index).
2. React report template → in-app `/runs/:id/report` + self-contained HTML export.
3. PDF via Playwright, CSV export, download buttons in the dashboard and history.
4. Optional LLM-written executive summary.
   ✅ *Exit:* every run produces a detailed report in 4 formats.

**Phase 4: Polish & robustness**
1. Design pass (theme, dark mode, empty/error states, responsive dashboard).
2. Retry one action; continue-on-failure semantics; politeness delay and robots.txt.
3. Run comparison: diff findings between two runs of the same URL (new / fixed / unchanged), using the stable finding IDs.

**Later (not in scope now):** scheduled runs, auth-gated crawling (login script), Lighthouse,
multi-user deployment (real job queue + DB), and a CI mode (`npx site-explorer run <url> --actions …`
that reuses the same RunManager).

---

## 11. Testing strategy

- **Fixture site:** `tests/fixtures/site/` is a small static site with *known* problems:
  a broken link, a redirect chain, a console error, a 404 image, an image without alt, a
  low-contrast button, a missing meta description, duplicate titles, a slow asset, and
  missing security headers. A test server serves it on a random port. Every action is
  asserted against this ground truth, so tests never depend on live sites.
- **Unit (vitest):** DAG resolution (prerequisites auto-added, cycles rejected), event-log
  replay, finding ID stability, severity/score mapping, report aggregation, and CSV escaping.
- **Integration:** each action runs headless against the fixture and its `result.json` is
  checked against snapshots.
- **E2E (Playwright driving our own app):** start a "Full audit" + "Test generation" run on
  the fixture, refresh mid-run (it must resume), approve the review gate, wait for
  completion, open the report, and download the PDF (non-empty, page count > 1).
- **Manual smoke** against the real sites used in v1 (caesarstone, loreal) before each phase is closed.

---

## 12. Risks & mitigations

| Risk | Mitigation |
|---|---|
| A long run dies if the Next dev server restarts | The event log and `run.json` are on disk. On boot, runs marked `running` become `interrupted` with a "Resume" button that re-runs from the first unfinished action. |
| Heavy collectors (axe, perf) slow the crawl | Collectors are opt-in. Per-collector timings are logged. axe is limited to visible/main content where possible. |
| External link checks hammer third-party sites | Off by default, low concurrency, per-host rate limit, cache. |
| LLM cost surprises | Estimate shown before start (pages × calls). Per-run cap on analyzed pages. |
| Live-site flakiness (carousels, A/B) | Documented in the report's limitations. Visual checks are flagged as such. |
| Very large sites | Hard caps (max pages/depth) stay. Streaming writes; the report paginates the appendix. |

---

## 13. Open questions for you

1. **The action list:** please paste the list you meant. The table in §2 is my proposal and can be swapped.
2. **Report audience:** a technical report (selectors, rule IDs), a client-facing one, or
   both (a "summary only" toggle)? This affects the template more than anything else.
3. **Visible browser:** keep headful as the default (as in v1), or default to headless with
   a "watch" toggle? Headless is needed for the parallelism planned in later phases.
4. **Deployment:** stays a local single-user tool? If it should be hosted or shared, the
   RunManager needs a real queue and storage, and auth is needed. That's a different phase 0.
5. **LLM provider default:** Anthropic or OpenRouter (the `feature/free-openrouter-default` branch is unmerged).

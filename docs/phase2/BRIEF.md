# Phase 2 team brief

Read this first, then `PLAN_V2.md` (§2 catalog, §4 interfaces, §5.3 step format, §6 safety,
§13 phase 2, §17 progress). The lead (the orchestrating session) owns this brief, the
shared contracts and merging. Ask the lead (put questions in your final report) rather than
changing a contract or another role's files.

## Goal of Phase 2

The **"Starter tests"** preset (discover, extract, smoke, links, form-validation, headers)
runs end to end from the UI on the fixture site and on a real site in read-only mode. The
v1 AI plan → review → generate → run flow lives on runs (ai-plan, review gate,
export-suite, run-suite), and **the exported suite passes in plain Playwright**. Findings
and test results are browsable in the dashboard. Settings page for host labels.

## Team and ownership

You work in **your own git worktree**. Edit only the files you own (plus new files inside
your own folders). Commit to your worktree branch; **do not push**. The lead merges.

| Role | Owns (edit freely) |
|---|---|
| **Full-stack dev A — engine & suite** | `src/lib/steps/**` (not `types.ts`), `src/lib/suite/**`, `src/lib/actions/builtin/{smoke,ai-plan,review,export-suite,run-suite}.ts`, `src/lib/analyzer.ts` (keep `/classic` working), `tests/unit/{steps,smoke,suite,aiPlan}*.test.ts` |
| **Full-stack dev B — checks** | `src/lib/actions/builtin/{links,headers,form-validation}.ts`, `src/lib/checks/**`, `src/lib/forms/**`, `src/app/api/settings/route.ts`, `tests/unit/{links,headers,formValidation,settingsApi}*.test.ts` |
| **Frontend dev** | `src/app/page.tsx`, `src/app/runs/[runId]/page.tsx`, `src/app/settings/**`, `src/app/dev/**`, `src/components/**`, `tests/fixtures/results/**` (sample data) |
| **UI expert** | `src/app/globals.css`, `src/app/layout.tsx`, `src/app/runs/page.tsx`, `src/app/classic/page.tsx` (a11y only), `docs/ui/**` |
| **QA engineer** | `tests/acceptance/**`, `tests/e2e/**`, `vitest.acceptance.config.ts`, `playwright.e2e.config.ts`, `docs/qa/**`, the `scripts` block of `package.json` (add `test:acceptance`, `test:e2e` only) |

**Shared, append-only:** `src/lib/actions/builtin/index.ts`. Devs A and B each append their
`registry.register(...)` lines in catalog order (smoke, links, form-validation, headers,
ai-plan, review, export-suite, run-suite). The lead resolves the merge.

**Contracts (read-only for everyone; propose changes in your report):**
`src/lib/steps/types.ts`, `src/lib/actions/results.ts`, `src/lib/actions/types.ts`,
`src/lib/runs/**`, `src/lib/safety/**`, `src/lib/types.ts`, `tests/fixtures/site.ts`.

## Worktree setup (do this first)

```bash
ln -s /home/user/site_explorer/node_modules node_modules   # shared deps; do NOT run npm install
npx tsc --noEmit                                           # must stay clean
npx vitest run tests/unit/<your files>                     # your tests
npx vitest run                                             # everything, before you finish
```

All dependencies are pre-installed (`archiver`, `@axe-core/playwright`, `cytoscape`,
`zod`, `tsx`, …). If you need another package, say so in your report instead of installing.
Chromium works headless with `chromium.launch()`.

If you run the app, build and start it on **your port**: dev A 3204, dev B 3205,
frontend 3202, UI expert 3201, QA 3203 (`npx next build && npx next start -p <port>`, or
`npx next dev -p <port>`). Use `SE_DATA_DIR=<a temp dir>` so runs don't mix.

## Fixture site

`tests/fixtures/site.ts` → `startFixtureSite()` returns `{ url, requests, mutations,
dangerousHits, close }`. The **`/qa/` section** holds Phase 2 ground truth (broken links,
redirect chain, 500 page, console errors, 404 image, failing fetch, missing/present
security headers, insecure cookie, three signup forms with native / JS / missing validation,
an account page with "Delete account" and "Sign out" that must never be triggered). Read the
comment block at the top of the QA section for exact behaviour. Crawl it with seed
`${site.url}qa/` and discover options `{ useSitemap: false }`.

Run it standalone for manual testing: create a tiny script that calls `startFixtureSite()`
and prints the URL, then run it with `npx tsx <script>`.

## Action contracts

| id | kind | risk | dependsOn | runsAfter | data type (`src/lib/actions/results.ts`) |
|---|---|---|---|---|---|
| `smoke` | page-collector | passive | discover | | `SmokeData` |
| `links` | site | passive | discover, extract | | `LinksData` |
| `form-validation` | site | interactive | extract | | `FormValidationData` |
| `headers` | page-collector | passive | discover | | `HeadersData` |
| `ai-plan` | site | passive | discover | | `AiPlanData` |
| `review` | gate | passive | ai-plan | | `ReviewData` |
| `export-suite` | site | passive | discover | smoke, links, form-validation, headers, review | `SuiteData` |
| `run-suite` | site | passive | export-suite | | `RunSuiteData` |

Rules for every action:
- **Findings:** `ctx.finding({ ruleId: "<action>:<rule>", severity, title, description, recommendation, url, pageId, locator?, evidence? })`.
  Severity: critical = broken for every visitor / security hole; serious = broken page or
  feature; moderate = degraded; minor = best practice; info = FYI. Every finding needs a
  concrete recommendation. Group repeated issues (`occurrences`) rather than flooding.
- **Tests:** actions that verify behaviour return `tests: GeneratedTest[]` (step format) and
  `records: TestRecord[]` (what happened in-app). Set `ActionSummary.tests` via `summarize`.
- **Progress:** `ctx.progress(done, total, message)`; check `ctx.signal.aborted` between units of work.
- **Browsers:** `const browser = await ctx.launchBrowser()` (honours Watch mode), contexts via
  `prepareContext(await browser.newContext({ ...GUARDED_CONTEXT_OPTIONS, viewport: { width: 1280, height: 900 } }))`.
  Always close what you open (`try/finally`).
- **Interactive actions:** install `new RequestGuard({ mode: ctx.safety.interactiveMode, origins: [...] })`
  on the context, wrap submits in `guard.allowSubmissions()`, and check every element against
  `ctx.guard.check({ label, href, formAction, locator })` before clicking (skip and record
  `action_skipped_dangerous` when dangerous). Report `mutatingRequestsSent`; it must be 0 in read-only mode.
- **Privacy:** never record field values of password fields or anything `isSensitiveKey()` matches;
  use `redactUrl` for URLs in evidence.
- **Availability:** `isAvailable()` when the action needs something (ai-plan: `ANTHROPIC_API_KEY` or `OPENROUTER_API_KEY`).
- **Exported suite safety:** the compiled suite must install an equivalent request guard as a
  Playwright fixture: when the source run was read-only, abort every non-GET/HEAD/OPTIONS
  request; always abort off-origin mutating requests. It must be self-contained (no imports from `src/`).

## API contracts

- `GET /api/actions` → `{ actions: [{ id, label, description, category, kind, risk, dependsOn, runsAfter, defaultOptions, available, unavailableReason }] }`
- Gate input: `POST /api/runs/<id>/actions/review/input` with `{ "input": { "plan": TestPlan } }`.
- Settings (dev B): `GET /api/settings` → `AppSettings` (`src/lib/safety/settings.ts`);
  `PUT /api/settings` with a full `AppSettings` body → saved settings, or `400 { error, errors[] }`.
- Results: `GET /api/runs/<id>/actions/<actionId>` → `{ actionId, summary, findings, data }`.
- Files: `GET /api/runs/<id>/files/<path relative to run folder>` (screenshots, `suite/suite.zip`).

## UI contract (frontend uses these class names; UI expert styles them in `globals.css`)

| Purpose | Classes |
|---|---|
| Severity badge | `.sev` + `.sev-critical` / `.sev-serious` / `.sev-moderate` / `.sev-minor` / `.sev-info` |
| Severity distribution bar | `.sev-bar` containing `span.sev-<level>` segments (inline `flex-grow`) |
| Test status | `.test-status` + `.passed` / `.failed` / `.skipped` |
| Findings | `.findings`, `.findings-toolbar`, `.findings-table`, `tr.finding-row`, `.finding-detail`, `.finding-evidence` |
| Case matrix (form validation) | `table.case-matrix`, cells `.case.pass` / `.case.fail` / `.case.skip` |
| Header matrix | `table.header-matrix`, cells `.hdr.ok` / `.hdr.missing` / `.hdr.weak` |
| States | `.state-empty`, `.state-loading`, `.state-error` |
| Review gate | `.review-bar` (sticky action bar with Approve & continue) |
| Settings | `.settings-form`, `.settings-table` |

Frontend: component-specific styles go in `src/components/results/results.css` (import it
from your component). Don't edit `globals.css`.

## Git

- Commit early and often in your worktree, with clear messages ending with:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01QZeznGoZF5Uckb67guYcW7
  ```
- Never push, rebase onto other branches, or edit files outside your ownership.

## Definition of done (each role)

1. `npx tsc --noEmit` clean; `npx vitest run` green (your tests and everything existing).
2. Your work is committed in your worktree.
3. Final report (your last message): branch name and worktree path, commits, what you built,
   how you verified it (commands and results), anything unfinished, contract change requests,
   and anything the lead must do when merging.

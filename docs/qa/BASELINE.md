# QA baselines

## Phase 3 (report) — 2026-12-02

**Pre-merge** (`5312e8a`, stubs only): unit 132/132; acceptance 94 passed, 86 failed, 1 skipped.
Every failure was in the new `report*.test.ts` files: `buildReport is not implemented yet` or the
report route missing. E2E 14 passed; the new report and theme specs failed (no report, no theme
control). The global safety teardown was clean.

**Post-merge** (QA branch merged with `site-testing-main`):

| Suite | Result |
|---|---|
| `npx tsc --noEmit` | clean (e2e specs included) |
| `npm run test:acceptance` | **181 passed, 1 skipped** (13 files, 187 s). The skip is the intrusive test, by design. |
| E2E report + theme specs | 8 of 10 passed on the earlier merge. Since then the edition-switch test was matched to the built markup (links with `aria-current`) but not re-run, and the axe matrix was dropped (MVP scope). The full e2e suite was not re-run, per the lead. |

One test was adjusted to the build: the technical edition shows the redacted request as JSON,
not as `METHOD URL`. The test now accepts any shape that shows the method, the URL and the
redaction markers.

---

## Post-merge (current) — 2026-12-01, `site-testing-main` d38cbde + QA follow-up commits

Everything is merged (dev A, dev B, frontend, UI expert, QA; the crawler skips dangerous links;
distinctive length fillers). All suites are green.

| Suite | Command | Result | Wall time |
|---|---|---|---|
| Type check | `npx tsc --noEmit` | clean | about 30 s |
| Unit | `npx vitest run` | **130 / 130 passed** (25 files) | 115 s |
| Acceptance | `npm run test:acceptance` | **93 passed, 1 skipped** (94 tests, 10 files) | 165 s |
| E2E | `npm run test:e2e` | **14 / 14 passed**; global safety teardown clean | 240 s (about 100 s `next build` + 4.0 min tests) |

- **The skipped test** is `safetyGate › intrusive actions …`, skipped by design: no intrusive
  action exists in Phase 2.
- **New since the merge:**
  - **Acceptance** (+4):
    - `suite › exported suite on a production host › its request guard aborts every mutating request, whatever the test does`
    - `reviewGate › review gate across reload and restart › replays the gate, resumes after a restart and completes on approval`
    - `formValidation › demo host with default options` (2 tests: full mode, zero mutations, invalid submits blocked)
  - **E2E** (+1): `hostLabel.spec.ts`
    - demo label set in `/settings` → New run → full mode with **zero** mutations under default options;
    - a `validSubmit: true` run reaches the fixture;
    - after the label is cleared, the next run is read-only.
- **E2E fixture safety:**
  - every test starts with default settings, and fails if the fixture recorded a mutation or a
    dangerous hit during it, unless the test opted in with `fullModeOnFixture`;
  - the global teardown fails the run if any is left over;
  - verified with a throwaway spec: one stray `POST /qa/signup` failed both the test and the
    teardown (`[e2e safety] mutating requests reached the fixture: POST /qa/signup`).
- **Port clash:** another worktree was running this same E2E config on port 3203 at the same time.
  The measured run used `SE_E2E_PORT=3213` (supported by `playwright.e2e.config.ts`). Two E2E runs
  can't share a port, so use the override when running in parallel.
- **Resolved since the pre-merge baseline:**
  - FINDING 1: the crawl now skips "Sign out" with reason `"dangerous"`; `dangerousHits` is `[]` everywhere.
  - FINDING 2: the axe colour-contrast issue on `/` is fixed.
  - The password-leak false positive was in the fixture data, not the code (`"aaaaaaa"` matched
    inside the Nickname too-long value); fixed with the per-field `qa…` length filler.

---

## Pre-merge (historical)

Recorded on 2026-12-01 on branch `worktree-agent-abc1c15c6dc702a23`, based on `e1bce13`
("Phase 2 setup"). No Phase 2 feature branch was merged yet, so `smoke`, `links`,
`form-validation`, `headers`, `ai-plan`, `review`, `export-suite`, `run-suite`, `/api/settings`,
`/settings` and the new dashboard tabs don't exist. **Every failure below is expected** and is
caused by a missing feature, except the two real findings marked **FINDING**.

## Type check and unit suite

| Command | Result |
|---|---|
| `npx tsc --noEmit` | clean (QA test files included) |
| `npx vitest run` | **61 / 61 passed**, 13 files, about 20 s |

## Acceptance — `npm run test:acceptance` (about 40 s pre-merge; 4–8 min once features exist)

**12 passed, 13 failed, 65 skipped** (90 tests in 10 files). Skipped = tests in files whose
`beforeAll` run failed with `Unknown action`, plus the intrusive test (always skipped in Phase 2).

| File | Pre-merge result | Reason |
|---|---|---|
| `fixtureGroundTruth.test.ts` | **11 / 11 pass** | HTTP / browser checks of the fixture `/qa/` ground truth |
| `smoke.test.ts` | 8 skipped (beforeAll) | `Unknown action "smoke"` |
| `links.test.ts` | 9 skipped (beforeAll) | `Unknown action "links"` |
| `headers.test.ts` | 8 skipped (beforeAll) | `Unknown action "headers"` |
| `formValidation.test.ts` | 13 skipped (beforeAll × 2) | `Unknown action "form-validation"` |
| `reviewGate.test.ts` | 2 fail | `Unknown action "review"` |
| `suite.test.ts` | 10 skipped (beforeAll) | `Unknown action "smoke"` |
| `starterPreset.test.ts` | 8 skipped (beforeAll) | `Unknown action "smoke"` |
| `settingsApi.test.ts` | 8 skipped (beforeAll) | `src/app/api/settings/route.ts` does not exist |
| `safetyGate.test.ts` | 1 pass (attestation), 1 skipped (intrusive), 11 fail | 8 × missing actions; 3 × crawl safety (below) |

**FINDING 1 — the crawl follows "Sign out" (pre-existing in the Phase 1 crawler).** A passive
crawl of `/qa/` requests `GET /qa/logout`, so the fixture's `dangerousHits` is
`[ 'GET /qa/logout' ]` and `/qa/logout` shows up as a crawled page (13 pages instead of 12).
The lead confirmed the new ground truth: denylisted links are not crawled and appear in
`sitemap.json` `skipped` with reason `"dangerous"`. The lead is fixing the crawler. Until that
lands, these tests fail: `safetyGate › passive crawl safety` (3 tests), and after the features
merge also every strict `dangerousHits === []` assertion (form-validation, links, suite, starter
preset).

## E2E — `npm run test:e2e` (build about 1.5 min + tests about 1.5 min pre-merge)

**6 passed, 7 failed** (13 tests). The infrastructure works: `next build && next start -p 3203`
with a temp `SE_DATA_DIR`, the fixture site from `globalSetup`, and the console-error guard.

| Test | Pre-merge | Reason |
|---|---|---|
| `pages › runs page lists the run` | **pass** | |
| `pages › cancel a run from the dashboard` | **pass** | |
| `pages › no console errors on /`, `/runs`, dashboard (every tab) | **pass** (3) | |
| `a11y › axe on /runs` | **pass** | |
| `a11y › axe on /` | **fail — FINDING 2** | serious `color-contrast` on the greyed "planned" action cards (`.action-card.planned .action-label`, `.risk`, `.action-note`). Owner: UI expert (`globals.css`) / frontend |
| `a11y › axe on /settings`, `pages › no console errors on /settings` | fail | `/settings` returns 404 (not built yet) |
| `settings › add host label…`, `settings › empty host…` | fail | `.settings-form` not found (not built yet) |
| `a11y › axe on the dashboard` | fail | `Unknown action "smoke"` creating the run |
| `starter › starter tests preset end to end` | fail | no "Starter tests" preset button yet |

## Expected after merge

- Acceptance: everything green except `safetyGate › intrusive…` (skipped by design: no intrusive
  action in Phase 2).
- E2E: everything green, provided the markup follows `TEST-PLAN.md` §8 and the planned-card
  contrast is fixed.

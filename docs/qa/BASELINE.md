# Pre-merge baseline (QA)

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

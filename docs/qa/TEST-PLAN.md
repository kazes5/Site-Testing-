# Phase 2 test plan (QA)

Owner: QA engineer. Covers the Phase 2 exit criterion from `PLAN_V2.md` §13: *the "Starter
tests" preset runs end to end, and the exported suite passes in plain Playwright*, plus the
§6 / §6.1 safety guarantees, the Settings page and the dashboard views.

Contracts under test: `docs/phase2/BRIEF.md` (action, API and UI contracts),
`src/lib/actions/results.ts`, `src/lib/steps/types.ts`, `src/lib/actions/types.ts`,
`src/lib/runs/**`, `src/lib/safety/**`, `tests/fixtures/site.ts` (`/qa/` section).

## 1. Scope

| In scope | Out of scope (later phases) |
|---|---|
| `smoke`, `links`, `headers`, `form-validation` against the fixture `/qa/` section | flows, flow-tests, fuzz, negative-paths (Phase 4) |
| `ai-plan` availability, `review` gate, `export-suite`, `run-suite`, plain-Playwright run of the exported suite | a11y / performance / responsive / visual actions (Phase 5) |
| Safety gate: production read-only default, demo label, opt-ins + hostname confirmation, dangerous-action guard, request guard, privacy | intrusive actions (none registered in Phase 2; the test skips with a note) |
| `GET /api/actions` availability, `GET/PUT /api/settings` | Report exports (Phase 3) |
| Dashboard: live progress, Findings / Tests / Form validation / Links / Headers / Smoke tabs, reload mid-run, cancel, Runs page, Settings page, no console errors, axe | Real production sites (manual, §14 real-world smoke) |

## 2. Risks (what the tests focus on)

| # | Risk | Impact | Covered by |
|---|---|---|---|
| R1 | A mutating request reaches a production site in read-only mode | Data written on a real site | `formValidation` (fixture `mutations` empty, `mutatingRequestsSent === 0`), `suite` (exported tests send no POST) |
| R2 | A dangerous control (Delete account, Sign out) is triggered | Destructive side effect | `formValidation` (account form skipped, no `POST /qa/account/delete`), `safetyGate` (`dangerousHits` empty for the whole run) |
| R3 | Secrets leak into run files (cookie values, password values) | Credential exposure in reports / CI artifacts | `headers` (cookie value `abc123` in no file), `formValidation` (typed password values in no record / event / finding) |
| R4 | In-app results and the exported suite disagree | CI says green while the app says red (or vice versa) | `suite` (per test id: in-app status == plain Playwright status == run-suite status) |
| R5 | The exported suite depends on the app (`src/`) | Suite unusable in CI | `suite` (self-contained imports, zip contents) |
| R6 | Findings flood (one finding per page per header) | Unusable findings table | `headers` (exactly one grouped finding per missing header, `occurrences`) |
| R7 | Unavailable actions start anyway / opt-ins bypassed | Run crashes mid-way or safety bypass | `safetyGate` |
| R8 | Dashboard loses state on reload, breaks a11y, logs console errors | Poor UX, regressions | e2e `starter.spec.ts`, `a11y.spec.ts`, `pages.spec.ts` |

## 3. Ground truth per fixture page

Seed `${site.url}qa/`, discover `{ useSitemap: false }`, `maxDepth: 2`. The crawl (measured on
the Phase 1 engine, adjusted for the crawler fix below) maps **12 pages** with these ids, and lists
`/qa/logout` in `sitemap.json` `skipped` with reason `"dangerous"`:

| Page id | Path | Status | Smoke | Links (as target) | Headers | Forms |
|---|---|---|---|---|---|---|
| `qa` | `/qa` (seed `/qa/`) | 200 | pass | — | missing CSP, XFO, nosniff, referrer; sets cookies `sid` (no HttpOnly / Secure / SameSite) and `prefs` (HttpOnly, SameSite=Lax) | — |
| `qa-broken-links` | `/qa/broken-links` | 200 | pass | source page of every broken link | missing all | — |
| `qa-console` | `/qa/console` | 200 | **fail**: console error `boom`, uncaught `uncaught kaboom`, `404 /qa/missing.png`, `500 /qa/api/fail` | — | missing all | — |
| `qa-signup` | `/qa/signup` | 200 | pass | — | missing all | `#signup` native validation: email (email, required), password (required, minlength 8), age (number 18–120), zip (pattern `[0-9]{5}`), nickname (maxlength 12) → every invalid case shows an error |
| `qa-signup-js` | `/qa/signup-js` | 200 | pass | — | missing all | `#signup-js` novalidate + JS (`aria-invalid`, `role=alert`) → errors shown |
| `qa-signup-novalidate` | `/qa/signup-novalidate` | 200 | pass | — | missing all | `#signup-nv` novalidate, required attrs, no JS → browser submits → **`form-validation:required-not-enforced`**, outcome `blocked-request` in read-only mode |
| `qa-account` | `/qa/account` | 200 | pass | — | missing all | `#delete-account` (submit "Delete account") → **skipped as dangerous**; link "Sign out" → `/qa/logout` |
| `qa-secure-headers` | `/qa/secure-headers` | 200 | pass | — | **all present** (CSP, XFO DENY, nosniff, referrer, permissions, HSTS) | — |
| `qa-missing` | `/qa/missing` | **404** | **fail** (`smoke:http-error`) | **broken** (404), foundOn `qa-broken-links` | missing all | — |
| `qa-old` | `/qa/old` → `/qa/older` → `/qa/target` | 200 after 301 + 302 | pass | **`links:redirect-chain`** (2 hops, final `/qa/target`) | missing all | — |
| `qa-target` | `/qa/target` | 200 | pass | ok | missing all | — |
| `qa-server-error` | `/qa/server-error` | **500** | **fail** (`smoke:http-error`) | **broken** (500), foundOn `qa-broken-links` | missing all | — |
| *(not crawled)* | `/qa/logout` | — | — | never requested (`checkedWith: "skipped"` if listed) | — | — (`skipped`, reason `"dangerous"`) |

Other ground truth: the site is `http://` → `headers:no-https`; external `http://127.0.0.1:1/dead`
refuses connections (only checked with `checkExternal: true`); `mailto:` and `#top` links are
ignored by link checks; every non-GET/HEAD request is recorded in `site.mutations`, every request
to `/qa/account/delete` or `/qa/logout` in `site.dangerousHits`.

**Crawl safety (ground truth, added by the lead):** the passive crawl does **not** follow links
that match the dangerous-action denylist. "Sign out" → `/qa/logout` is never requested; it appears
in `sitemap.json` `skipped` with reason `"dangerous"`, and `site.dangerousHits` stays `[]` for
*any* run on `/qa/` (crawl, link checks, form validation, exported suite). QA measured the gap on
the Phase 1 crawler (it visited `GET /qa/logout`); fixed by the lead and merged in Phase 2.

**Invalid submits never go through (design, accepted by the lead):** form-validation never lets a
deliberately invalid submission reach the server, **even in full mode**. Only `valid-submit` cases
are wrapped in `allowSubmissions()`, and they exist only when `interactiveMode === "full"` **and**
the option `validSubmit: true`. So on a demo/staging host (or production with the opt-in) and
default options, the run is full mode but the fixture records **zero** mutations; POSTs appear
only with `validSubmit: true` (the valid submit of `/qa/signup`, `/qa/signup-js`,
`/qa/signup-novalidate`). In full mode an invalid submit on `/qa/signup-novalidate` is still
aborted (`blocked-request`) and reported as `form-validation:required-not-enforced`.

**Length-case filler (ground truth, merged in `76c1828`):** form-validation's too-short / too-long
values are not `"aaaa…"` but a distinctive per-field code: `"qa"` + the first 4 base-36 characters
of the FNV-1a hash of the field's name (falling back to id, then label), repeated and cut to the
exact length (`lengthFiller()` in `src/lib/forms/cases.ts`). Example shape: `qa3f9zqa3f9…`. So
the password value typed in the too-short case (7 characters, starts with `qa`) can never
coincidentally match inside another field's value; the privacy checks that it appears nowhere
outside `data.tests` and the exported specs stay strict. (QA's first post-merge run flagged a
false positive: `"aaaaaaa"` was a substring of the Nickname too-long value.)

## 4. Test matrix

Automated test names are `file › describe › it`. "AT" = `tests/acceptance`, "E2E" = `tests/e2e`.

### 4.1 smoke (`AT/smoke.test.ts`)

| Scenario | Expected | Test |
|---|---|---|
| `/qa/console` | `passed:false`; `consoleErrors` ∋ `boom`; `pageErrors` ∋ `uncaught kaboom`; `failedRequests` ∋ `/qa/missing.png` 404 and `/qa/api/fail` 500; ≥1 smoke finding on the page | `smoke › /qa/console fails with …` |
| `/qa/server-error` | `status 500`, `passed:false`, finding `smoke:http-error` | `smoke › main document 500 → smoke:http-error` |
| `/qa/missing` | `status 404`, finding `smoke:http-error` | `smoke › main document 404 → smoke:http-error` |
| healthy pages | `passed:true`, no smoke findings on them | `smoke › healthy pages pass with no findings` |
| tests + records | one `GeneratedTest` per page, `records` ids == `tests` ids, statuses match `pages[].passed`, `summary.tests` matches | `smoke › tests and records …` |
| failing records | failed record has a failing step and an `error` | `smoke › failed records carry the failing step` |

### 4.2 links (`AT/links.test.ts`)

| Scenario | Expected | Test |
|---|---|---|
| `/qa/missing` | `status 404`, `ok:false`, `foundOn` ∋ `qa-broken-links`, finding mentions it | `links › 404 and 500 links are broken …` |
| `/qa/server-error` | `status 500`, `ok:false`, `foundOn` ∋ `qa-broken-links` | same |
| `/qa/old` | `redirectChain.length === 2`, `finalUrl` ends `/qa/target`, `ok:true`; exactly one `links:redirect-chain` finding | `links › redirect chain of 2 hops …` |
| external dead link, default | not reported broken (absent or `checkedWith:"skipped"`), `checkExternal:false` | `links › external links are not checked by default` |
| external dead link, `checkExternal:true` | `external:true`, `ok:false`, `status:null`, `error` set, finding | `links › checkExternal reports the dead external link` |
| mailto / fragment | no `LinkCheck` for `mailto:` or `#top` | `links › mailto and fragment links are ignored` |
| dangerous link `/qa/logout` | never requested (`dangerousHits` `[]`); if listed, `checkedWith:"skipped"` | `links › never requests the dangerous Sign out link` |
| totals | `broken === 2` (internal), `checked === links.length`, `redirects ≥ 1` | `links › totals match the link list` |

### 4.3 headers (`AT/headers.test.ts`)

| Scenario | Expected | Test |
|---|---|---|
| missing headers | data: every page except `/qa/secure-headers` has `content-security-policy`, `x-frame-options`, `x-content-type-options`, `referrer-policy` = `null`; secure page has all | `headers › header data per page` |
| grouping | exactly one finding per missing header rule (matched by `/csp\|content-security/`, `/frame/`, `/nosniff\|content-type-options/`, `/referrer/`) with `occurrences` == pages missing it (>1); no such finding on `/qa/secure-headers` | `headers › one grouped finding per missing header …` |
| https | finding `headers:no-https`, every page `https:false` | `headers › headers:no-https on the http fixture` |
| cookie `sid` | data `httpOnly:false`, `sameSite:null`; HttpOnly finding mentions `sid` with severity **serious**; SameSite finding mentions `sid` | `headers › insecure session cookie sid …` |
| cookie `prefs` | data `httpOnly:true`, `sameSite` Lax; no HttpOnly/SameSite finding mentions `prefs` | `headers › good cookie prefs is not flagged` |
| privacy | cookie value `abc123` appears in no file of the run folder; `cookies[]` has no `value` | `headers › cookie values never recorded` |

### 4.4 form-validation (`AT/formValidation.test.ts`)

| Scenario | Expected | Test |
|---|---|---|
| production default | `run.safety.interactiveMode === "read-only"`, `data.mode === "read-only"` | `form-validation (production) › runs read-only` |
| `/qa/signup` | cases include empty-submit, required-blank, bad-format, too-short, below-min, above-max; every case `passed`, outcomes never `no-error`/`blocked-request`/`navigated`; no `valid-submit` executed | `… › native validation cases pass` |
| `/qa/signup-js` | cases pass (`error-shown`) | `… › JS validation cases pass` |
| `/qa/signup-novalidate` | a case with outcome `blocked-request`, `passed:false`; finding `form-validation:required-not-enforced` on that page | `… › missing validation → required-not-enforced / blocked-request` |
| `/qa/account` | form has `skippedReason`, no executed case; `action_skipped_dangerous` event | `… › account form skipped as dangerous` |
| request guard | `mutatingRequestsSent === 0`, `blockedRequests ≥ 1`; fixture `mutations` = []; no `POST /qa/account/delete` | `… › no mutating request reached the site` |
| privacy | password values typed (from the generated steps) appear in no record, event, finding, case or other file; password `FormCase.value` redacted | `… › password values never recorded` |
| tests + records | ids line up, `summary.tests` matches | `… › tests and records line up` |
| demo, default options | `interactiveMode:"full"`, `data.mode:"full"`, no `valid-submit` executed, novalidate invalid submits still `blocked-request` (never let through), `mutatingRequestsSent:0`, fixture `mutations` = [] | `form-validation (demo host, default options) › …` |
| demo + `validSubmit:true` | `interactiveMode:"full"`, `data.mode:"full"`, a `valid-submit` case `accepted`, `mutations` non-empty (POST to signup forms), still no `POST /qa/account/delete` | `form-validation (demo host, validSubmit) › …` |

### 4.5 safety gate (`AT/safetyGate.test.ts`)

| Scenario | Expected | Test |
|---|---|---|
| interactive on production, no opt-in | run created, `interactiveMode:"read-only"` | `safety gate › interactive actions on production run read-only` |
| form-submissions opt-in without hostname | `createRun` throws "Type the hostname …" | `… › opt-in without the hostname is refused` |
| opt-in + hostname | `interactiveMode:"full"`, `confirmedHost` set | `… › opt-in with the hostname lifts read-only` |
| demo label | `hostLabel:"demo"`, `interactiveMode:"full"` without opt-in | `… › demo host runs full` |
| intrusive | no intrusive action registered in Phase 2 → **skipped with a note**; when one exists: refused without opt-in, accepted with opt-in + hostname | `… › intrusive actions need the opt-in` |
| unavailable `ai-plan` (no API keys) | `isAvailable().available === false` with a reason naming the key; `createRun` throws "… is not available: <reason>"; `GET /api/actions` → `available:false`, `unavailableReason` set | `… › ai-plan without API keys …` |
| catalog | registered actions have the contract kind / risk / dependsOn / runsAfter | `… › catalog matches the action contracts` |
| crawler safety | after a run on `/qa/`, `site.dangerousHits` is `[]`, `GET /qa/logout` never requested | `passive crawl safety › the passive crawl never follows Sign out / Delete links` |
| skipped dangerous link | `sitemap.json` `skipped` has `/qa/logout` with reason `"dangerous"`; 12 pages crawled, `/qa/account` still crawled | `passive crawl safety › the skipped dangerous link is listed …` |
| passive checks | smoke + links + headers run: `dangerousHits` `[]` (links never requests `/qa/logout`) | `passive crawl safety › a run with every Phase 2 passive check …` |

### 4.6 review gate + suite (`AT/reviewGate.test.ts`, `AT/suite.test.ts`)

| Scenario | Expected | Test |
|---|---|---|
| review with stub ai-plan | run pauses `awaiting_input` at `review`; `submitInput(runId,"review",{plan})` → `ReviewData.plan` == edited plan, `approvedCount` == included cases; `<runDir>/test-plan.json` == plan | `review gate › …` |
| review cancel | cancelling while waiting → `cancelled` | `review gate › cancel while waiting` |
| export-suite | `suite/playwright.config.ts`, specs, `suite/suite.zip` exist; `SuiteData.files` exist with test counts; `testCount` == smoke + form-validation tests; `sources` per action | `suite › export-suite writes …` |
| self-contained | no import of `src/`, `@/` or a path outside `suite/`; bare imports only `@playwright/test` / node built-ins | `suite › the exported suite is self-contained` |
| request guard in suite | read-only source run → the suite contains a request guard fixture (route + abort for non-GET/HEAD/OPTIONS) | `suite › the read-only suite installs the request guard` |
| zip | valid zip containing `playwright.config.ts` and every spec | `suite › suite.zip contains the suite` |
| run-suite | every exported test has a `RunSuiteData` record; per id, status == in-app record status; stats add up | `suite › run-suite results equal the in-app records` |
| plain Playwright | `npx playwright test -c suite/playwright.config.ts` (JSON reporter) → per id (title/tag contains the id), status == in-app status | `suite › plain Playwright results equal the in-app records` |
| no mutation | plain-Playwright run and run-suite send no non-GET request to the fixture | `suite › running the exported form tests sends no mutating request` |
| guard on a production host (gap test) | a probe spec added to a copy of the read-only suite drives the novalidate form: fetch POST/PUT/PATCH/DELETE, an off-origin POST, a beacon, the suite's own `submit` step and a DOM `form.submit()` — all aborted (`seGuard.blocked` ≥ 6), the fixture sees the GET but no mutation | `exported suite on a production host › its request guard aborts every mutating request, whatever the test does` |
| review across reload and restart (gap test) | while waiting at review: the event log (from 0 and from a mid `since`) ends at `awaiting_input` for review; a new RunManager (restart) marks the run `interrupted` (discover, ai-plan succeeded; review cancelled); `resume()` waits at review again without re-running succeeded actions; approve → `completed`, `test-plan.json` written | `review gate across reload and restart › replays the gate, resumes after a restart and completes on approval` |

### 4.7 Starter preset (`AT/starterPreset.test.ts`)

All six actions `succeeded`, run `completed`; 12 pages (no `/qa/logout`), `dangerousHits` `[]`; per action the affected-page sets equal ground
truth: smoke failing pages = {console, server-error, missing}; links broken = {missing,
server-error}; headers rules present; form-validation findings only on signup-novalidate;
`summary.findingCounts` sum == `findings.length`; every finding has title, description,
recommendation, a valid severity and a stable 16-hex id; `mutations` = [].

### 4.8 Settings API (`AT/settingsApi.test.ts`)

`GET` → defaults `{ hostLabels:{}, denylistExtra:[], allowlistExtra:[] }`; `PUT` valid → 200, body
== saved, `settings.json` written, `GET` returns it, `loadSettings()` agrees; `PUT` invalid label
→ 400 `{ error, errors[] }`; `PUT` malformed JSON → 400; the gate uses the saved label.

### 4.9 E2E UI (`tests/e2e/*.spec.ts`)

| Flow | Test |
|---|---|
| New run → "Starter tests" preset → URL `/qa/` → only paths `/qa` → attestation → Start → dashboard live progress → reload mid-run keeps state → completes | `starter.spec.ts › starter tests preset end to end` |
| Findings tab: `.findings-table` rows by severity (`.sev-*`), detail opens | same |
| Tests tab: `.test-status.passed/.failed` records | same |
| Form validation tab: `table.case-matrix` with `.case.pass/.fail/.skip`, read-only banner | same |
| Links / Headers (`table.header-matrix`) / Smoke tabs render | same |
| Settings: add host label `127.0.0.1` = demo, save, reload, persists | `settings.spec.ts` |
| Settings label changes a run's mode end to end (gap test): label demo in `/settings` → New run (Map only + Form validation, no opt-in) → run `hostLabel:"demo"`, `interactiveMode:"full"`; header says demo, not read-only; Form validation banner `.rx-mode-banner.full` "Full mode (demo)"; default options → `mutatingRequestsSent:0`, zero fixture mutations; a second run with `validSubmit:true` → `POST /qa/signup` reaches the fixture (`mutatingRequestsSent` == fixture mutations), no dangerous hit; labels cleared → next run read-only | `hostLabel.spec.ts` (opted in to full mode for the validSubmit run) |
| Runs page lists the run | `pages.spec.ts › runs page lists runs` |
| Cancel a running run | `pages.spec.ts › cancel a run` |
| No console errors on `/`, `/runs`, `/settings`, dashboard | `pages.spec.ts › no console errors` |
| axe: no serious/critical violations on `/`, `/runs`, `/settings`, dashboard | `a11y.spec.ts` |

Every E2E test uses a `page` that fails on any browser console error or uncaught page error
(`tests/e2e/helpers.ts`). `pages.spec.ts` uses only Phase 1 actions (discover, extract) so it runs
independently of the Phase 2 actions; the starter spec and the dashboard axe test start full
Starter runs. Specs run serially on one worker (one active run at a time; settings are global).

**Fixture safety in E2E.** An automatic fixture (`fixtureSafety` in `tests/e2e/helpers.ts`)
resets the app's settings to defaults before **every** test (so a demo label saved by
`settings.spec.ts` or `hostLabel.spec.ts` can never make a later run full mode), and fails the
test if the fixture recorded a mutating request or a dangerous hit while it ran. Only a test
that sets `test.use({ fullModeOnFixture: true })` may cause mutations; they are trimmed from the
counters afterwards (dangerous hits still fail it). As a backstop the **global teardown fails the
run** if any mutation or dangerous hit is left on the fixture. The counters are read and trimmed
through a small control endpoint started by `global-setup.ts` (`SE_E2E_CONTROL_URL`).

## 5. Safety matrix

| Host label | Opt-in | Hostname typed | Passive actions | Interactive (form-validation) | Valid submits | Intrusive | Test |
|---|---|---|---|---|---|---|---|
| production (default) | none | — | run | **read-only** (invalid cases only; request guard aborts any POST) | off | refused | `safetyGate`, `formValidation (production)` |
| production | formSubmissions | no | — | **run refused** | — | — | `safetyGate › opt-in without the hostname is refused` |
| production | formSubmissions | yes | run | full | allowed (`validSubmit`) | refused | `safetyGate › opt-in with the hostname lifts read-only` |
| demo / staging | none | — | run | **full** | allowed with `validSubmit:true` | refused | `safetyGate › demo host runs full`, `formValidation (demo host)` |
| any | intrusive | yes | run | per row above | per row above | run | skipped (no intrusive action in Phase 2) |

Always on, in every row: dangerous-action guard (Delete account / Sign out never triggered —
`dangerousHits` empty), off-origin mutating requests aborted, password and cookie values never
recorded, exported suite carries the request guard (read-only runs abort every
non-GET/HEAD/OPTIONS request).

## 6. Exit criteria for Phase 2

1. `npx tsc --noEmit` clean; `npx vitest run` (unit) green.
2. `npm run test:acceptance` green, except tests explicitly skipped with a note (intrusive; ai-plan
   live call). The crawler skips denylisted links (§3) and `dangerousHits` is `[]` in every scenario.
3. `npm run test:e2e` green (starter flow, settings, runs, cancel, console, axe).
4. Zero mutating requests to the fixture in every read-only scenario (in-app and exported suite).
5. The exported suite passes/fails test-for-test like the in-app records, in plain Playwright.
6. Manual: one passive + read-only run against a real production site with no opt-ins shows
   `mutatingRequestsSent: 0` (PLAN_V2 §14 real-world smoke).

## 7. How to run

```bash
ln -s /home/user/site_explorer/node_modules node_modules   # once per worktree
npx tsc --noEmit
npx vitest run                                             # unit (~1 min)
npm run test:acceptance                                    # acceptance (~3 min, real Chromium)
npx vitest run --config vitest.acceptance.config.ts tests/acceptance/smoke.test.ts   # one file
npm run test:e2e                                           # e2e: builds the app, starts it on :3203 (~4 min)
npx playwright test --config playwright.e2e.config.ts tests/e2e/settings.spec.ts     # one spec
SE_E2E_SKIP_BUILD=1 npm run test:e2e                       # reuse an existing .next build
SE_E2E_PORT=3213 npm run test:e2e                         # another port when 3203 is busy (e.g. a parallel worktree)
```

- Acceptance tests use a temp `SE_DATA_DIR` per file (suite tests use one under the gitignored
  `test-results/.qa-acceptance/` (gitignored; the dot keeps tsc out) so the exported suite resolves `@playwright/test`).
- E2E: `globalSetup` starts the fixture site and a temp `SE_DATA_DIR`, written to
  `test-results/e2e-env.json`; the web server is `next build && next start -p 3203` with that data dir.
- The pre-merge baseline is in `docs/qa/BASELINE.md`.

## 8. Assumptions the implementation must match

Where the contracts leave room, the tests assume the following (devs: match these, or tell QA):

**Acceptance**
- Finding rule ids: `smoke:http-error` (main document ≥ 400), `links:redirect-chain`,
  `headers:no-https`, `form-validation:required-not-enforced` exactly; missing-header rules
  contain `csp`/`content-security`, `frame`, `nosniff`/`content-type-options`, `referrer`; cookie
  rules contain `httponly` and `samesite` (case-insensitive) and name the cookie in title,
  description, locator or evidence.
- `LinkCheck.redirectChain` for `/qa/old` has 2 entries (`/qa/old`, `/qa/older`); a redirect is
  `ok:true`. `foundOn` holds page ids (`qa-broken-links`).
- One smoke `GeneratedTest` per crawled page; `records[i].id` == a `tests[].id`.
- form-validation option to enable valid submits is `validSubmit: true`; external link checking
  option is `checkExternal: true`.
- Password values: the step `fill` values for password fields may appear only in `data.tests`
  (the steps must be runnable) and in the exported spec files; never in records, step titles,
  events, findings or `FormCase.value`.
- Exported suite: every compiled test's title (or tag/annotation) contains its `GeneratedTest.id`
  (v1 used `@<id>` tags), so plain-Playwright results map back to in-app records.
- `SuiteData.files[].path` and `zip` are relative to the run folder.

**E2E (markup)** — locators by role/label plus the brief's UI-contract class names:
- New run: preset chip button named **"Starter tests"**; URL input labelled **"URL"**; include
  field with placeholder `/docs, /blog`; attestation checkbox "I own this site…"; button
  **"Start run"**; presets "Starter tests", "Map only", ….
- Dashboard: tabs are `role="tab"` buttons named **Findings**, **Tests**, **Form validation**,
  **Link checks**, **Headers**, **Smoke** (accessible name *starts with* that word; counts may follow).
  Status pill `.pill.pill-<status>`; overall progress `role="progressbar"` named "Overall progress".
- Findings tab: `.findings-table` with `tr.finding-row` each containing a `.sev.sev-<level>` badge;
  rows ordered by severity (critical → info); clicking a row shows `.finding-detail`.
- Tests tab: one `.test-status` per record with `.passed` / `.failed` / `.skipped`.
- Form validation tab: `table.case-matrix` with `.case.pass` / `.case.fail` / `.case.skip` cells,
  and a read-only banner whose text contains **"read-only"** when the run was read-only.
- Headers tab: `table.header-matrix` with `.hdr.missing` cells; Links and Smoke tabs render
  without `.state-error`.
- Settings page at **`/settings`** (as built): `.settings-form`; **"Add host"** appends an editable
  row to `.settings-table` with a text input labelled **"Host, row N"** and a select labelled
  **"Label for <host|row N>"** (production / staging / demo); **"Save"** submits the whole form.
- Form validation banner: `.rx-mode-banner.read-only` ("Read-only on production…") or
  `.rx-mode-banner.full` ("Full mode (demo)…"). Run header (`.run-header`) shows the host label
  and, on production, "(interactive actions read-only|full)".
- Runs page lists each run with a link named after the host; dashboard **Cancel** button.

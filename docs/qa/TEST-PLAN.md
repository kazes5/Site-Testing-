# Test plan (QA)

Phase 3 (report) comes first; the Phase 2 plan (Starter tests, safety, dashboard) follows unchanged
under "Phase 2 test plan" and still applies.

# Phase 3 test plan: the report

Owner: QA engineer. Covers the Phase 3 exit criterion (`docs/phase3/BRIEF.md`): *a Starter-tests
run on the fixture `/qa/` section produces both editions in all formats; the numbers match the
action results; no secrets in any output; the client edition has no technical identifiers; the
PDF has more than one page; axe reports no violations on the in-app report in both editions and
both themes*, plus the theme toggle.

Contracts under test: `src/lib/report/{types,rules,index}.ts`, `src/lib/runs/index.ts`
(`buildReportAfterRun`, `report_ready`), `src/lib/runs/types.ts`, `src/lib/actions/results.ts`,
and the API in the brief (`GET/POST /api/runs/<id>/report`, `GET/PUT /api/runs/<id>/report/branding`).

## P3.1 Risks

| # | Risk | Covered by |
|---|---|---|
| P1 | Report numbers disagree with the action results (counts, tests, top issues) | `AT/reportModel` |
| P2 | Technical identifiers (rule ids, `role=`/CSS locators, request lines, stack traces) reach a client | `AT/reportFormats` (HTML markup + PDF text), e2e `report.spec` (in-app markup) |
| P3 | Secrets in a report (cookie value, typed passwords, Authorization/Cookie headers) | `AT/reportFormats › no secrets …` (every response, every file under `report/`) + credentials planted in a tampered run |
| P4 | A CSV opened in a spreadsheet runs a formula, or breaks on quotes/newlines | `AT/reportFormats › hostile values …` |
| P5 | Branding carries script (SVG logo, HTML in text) or bloats the report | `AT/reportApi › branding` (400s, escaping) |
| P6 | No report for cancelled / resumed runs, or a stale one after regenerate | `AT/reportApi` |
| P7 | Report page inaccessible (contrast in the dark theme, small screens) | e2e `report.spec › axe …` (8 combinations, 0 violations of any impact) |
| P8 | The wrong theme flashes before hydration; the toggle crashes without localStorage | e2e `theme.spec` |

## P3.2 Report ground truth (Starter tests on `/qa/`, read-only production host)

The run is the Phase 2 Starter preset (§3 below): 6 actions, all `succeeded`, run `completed`,
12 crawled pages, `/qa/logout` skipped as dangerous. The report must say:

| Model field | Expected |
|---|---|
| `report_ready` | exactly one event, after the final `run_status`, no `error`; `generatedAt` == `report.json` |
| `run` | `runId`, `url` = seed, `host` `127.0.0.1`, `hostLabel` `production`, `status` `completed`, `durationMs` > 0, `finalOrigin` = fixture origin, `toolVersion` = package.json version |
| `safety` | `interactiveMode` `read-only`, no opt-ins, `confirmedHost` null, **`productionNotice` null** (nothing submitted or intrusive ran) |
| `summary.findingCounts` | == Σ `summary.findingCounts` over every `actions/*/result.json` == counts of the findings by severity |
| `summary.tests` | == Σ `summary.tests` over every action **except `run-suite`** (it re-runs the exported tests; its counts stay in its own section) == record statuses (smoke + form-validation); passed > 0, failed > 0 |
| `summary.topIssues` | 1–10 entries, **no info**, `rank` 1..n, ordered by **severity** (critical > serious > moderate > minor), then **pages affected** (descending), then **occurrences** (descending) — lead decision, replaces "weight × pages"; each rule exists in the results with that severity; `pages` between the distinct pages its findings name and 12; no left-out non-info rule is more severe than the last issue, or as severe with more pages (fewer than 10 issues → every non-info rule is listed); `plainTitle` without the rule id |
| `summary.scores` | unique categories, 0–100 or null, `basis` text; Functional and Security non-null (Functional < 100); Accessibility / Performance null if present |
| `summary.narrative` | `source: "template"` (the tests run without API keys), no rule ids |
| `sections` | one per action of the run **in catalog order** (`createRegistry().list()`: discover, extract, smoke, links, form-validation, headers); status/label = run state; `method` text; metrics for the test actions; `tests` == the action's `summary.tests`; finding groups == exactly the action's rule ids, every catalog text field filled; visuals' files exist; form-validation has a table visual |
| `RULES` | an entry for every rule id the run emitted |
| `siteMap` | `pages` 12, `rows` = sitemap page ids, `/qa/missing` 404, `/qa/server-error` 500, `sources.sitemap` 0, `dangerousSkipped` lists the crawl skip `/qa/logout` (label "Sign out" when set) and the form skipped by form-validation ("Delete account"), `notCrawled.dangerous` ≥ 1, `graphImage` → a PNG under `report/` |
| `pages` (appendix) | one per crawled page (statuses match); a finding is listed on **every page it affects** (per-page counts may add up to more than the findings total; the grouped missing-CSP finding appears on several pages); every finding that names a `pageId` is listed on that page; `siteMap.rows[i].findings` == that page's `findings.length`; `/qa/signup` form `signup` (POST, ≥ 5 fields, a required password field, no values); `/qa/account` lists `delete-account` |
| `methodology` | a text per action of the run; ≥ 3 limits including the §6 known limits (real data / hidden states …) and the guard caveat |
| `branding` | null until set |

## P3.3 Edition rules

| Content | Client edition (HTML markup without `<style>`, and PDF text) | Technical edition |
|---|---|---|
| Rule ids (every rule id in the results, e.g. `links:broken`) | **never** | every one |
| Locators recorded by actions (`#signup-nv`, `cookie:sid`, Playwright `role=<role>[name=…]`, `… >> …`) | **never** (ARIA attributes such as `role="img"` / `role="region"` are fine: the check matches locator syntax, not a bare `role=`) | every one |
| Requests (`GET http…`, `POST /…`, request objects) | **never** | shown (redacted) for findings with `evidence.request` (checked with a planted request) |
| Stack frames (`at fn (http://…:12:3)`) | **never** | allowed |
| Plain titles of every finding group and top issue | yes | technical titles |
| Per-page appendix | not required | every crawled page's path |
| Branding (client name, prepared by, intro, logo) | on the cover, before the first `<h2>` | not required |

Exports: `report-<edition>.html` is a complete, self-contained document (`<!doctype html>`,
`<html lang>`, `<title>`, root `.report-doc[data-edition]`, no `<script src>`, no stylesheet links,
no `url(http…)` or `@import`, every `<img>`/media `src` a `data:` URI, the site map embedded). PDF:
`%PDF-`, A4 MediaBox (595 × 842 pt ± 3), more than one page, the host in the text at least once per
page (header/footer), technical pages ≥ client pages. CSV/JSON are technical only.

## P3.4 Test matrix

### Acceptance (`tests/acceptance/report*.test.ts`, real runs through `getRunManager()`)

| File | What |
|---|---|
| `reportModel.test.ts` | every row of §P3.2 (24 tests) |
| `reportFormats.test.ts` | every format × edition through the route handler: 200 + content type; `download=1` → `attachment; filename=….<ext>`; json == `report.json`; renders cached as `report-{client,technical}.{html,pdf}`, `findings.csv`, `tests.csv`; unknown format/edition → 400; §P3.3 for HTML and PDF; CSV: strict RFC 4180 parse, equal column counts, findings.csv one row per finding with rule and severity columns, tests.csv one row per test record with a status column whose counts == `summary.tests` and every record id; no cell starts with `= + - @ TAB CR`; **no secrets** (`abc123`, every password typed by form-validation, Authorization/Cookie header values) in any response or file under `report/` (PDFs as extracted text); **tampered copy of the run**: formulas, `"`/`,`/newline and a request with `Authorization: Bearer …`, `Cookie: sid=abc123`, `?token=…` planted in `result.json` → CSV cells neutralised and round-tripped, the technical HTML shows the request redacted (method, URL with `token=[REDACTED]`, `authorization: [REDACTED]`), the client HTML doesn't show it, the token and cookie value appear nowhere |
| `reportApi.test.ts` | 404 for an unknown run (every format, POST, branding GET/PUT); bad run ids → 400/404; **409** for GET/POST while the run is `running`; **cancel** after discover → `cancelled`, one `report_ready`, model and sections carry the cancelled statuses, the client HTML names each action that didn't run and says so; **resume** → completes, second `report_ready`, newer `generatedAt`; `POST` → `{ generatedAt }` newer, `report.json` updated, the next GET renders from it; GET rebuilds a deleted `report.json`; **branding**: GET empty → PUT → `branding.json`, model and GET equal, report regenerated, the client cover shows the text (escaped: `<b>` never raw) and a PNG/JPEG data-URI image before the first `<h2>`, the client PDF has the client name; boundaries (200 / 200 / 1,000 characters, JPEG) accepted; rejected with `400 { error }` and branding unchanged: SVG (base64 and utf8), GIF, remote URL, `javascript:`, PNG > 200 kB, 201-character names, 1,001-character intro, a non-string, malformed JSON |

### E2E (`tests/e2e/report.spec.ts`, `tests/e2e/theme.spec.ts`; helpers in `tests/e2e/theme.ts`)

| Flow | Test |
|---|---|
| Starter run (API) → report ready → dashboard **Report** link/button → `/runs/<id>/report`, `.report-doc` shows the host | `report › open the report from the dashboard …` |
| Edition switch: technical → URL `edition=technical`, `data-edition`, rule ids visible; reload keeps it; client → no rule ids / locators in the `.report-doc` markup; direct `?edition=technical` | `report › switch editions …` |
| Download links for html×2, pdf×2, json, csv×2 (union over both edition views): accessible names mention the format; each 200 with the right content type and size; a real click download of the client PDF | `report › download every format …` |
| Regenerate → POST 200, newer `generatedAt` | `report › regenerate …` |
| Branding form: oversized logo refused in the browser; fill, logo preview, Save → PUT 200 → client cover shows it, kept after reload | `report › branding form …` |
| axe (wcag2a/aa, 2.1 A/AA, 2.2 AA, best-practice), **0 violations of any impact**: client/technical × light/dark (`emulateMedia`) × 1400/390 px | `report › axe …` |
| Theme: default system; dark chosen on a light OS → kept on `/`, `/runs`, `/settings` and reload; `data-theme` already `dark` when `<body>` is inserted and at the first animation frame, body background already the dark paper (no flash) | `theme › dark chosen …` |
| Light chosen on a dark OS → first frame light | `theme › light chosen …` |
| System follows the OS live and is remembered | `theme › system follows …` |
| The `localStorage` getter throws → page loads, toggle works, no console error | `theme › … localStorage throws` |

The existing fixture safety applies to every new test (settings reset, no mutation or dangerous hit
on the fixture, strict global teardown); the report runs are read-only.

## P3.5 Assumptions the implementation must match

**API and model (dev A, dev B)**
- Route modules `src/app/api/runs/[runId]/report/route.ts` (`GET`, `POST`) and
  `src/app/api/runs/[runId]/report/branding/route.ts` (`GET`, `PUT`), handlers `(req: NextRequest, { params: { runId } })`.
- The report routes use `getRunManager()` or `readRunState` (the tests run with the singleton; a
  second `RunManager` would mark the active run interrupted).
- Unknown `format` or `edition` → 400. The tests always pass `edition` for html/pdf.
- `download=1` → `Content-Disposition: attachment; filename="….html|pdf|json|csv"` (CSV names contain `findings` / `tests`).
- Branding `PUT` body is a `ReportBranding` (not wrapped); `GET`/`PUT` answer with the branding
  object (a `{ branding }` wrapper is accepted too); `GET` before any branding → 200 with `null` or `{}`; 400 bodies have `error` (string).
- "200 kB": the tests use about 1 kB (accepted) and about 270 kB (rejected), so decoded size or data-URL length both work.
- `findings.csv`: one row per finding in the action results, with a rule-id column (header contains
  "rule") and a severity column. `tests.csv`: one row per test record with the record id and a
  `status` column (`passed` / `failed` / `skipped`). The formula prefix (e.g. `'`) keeps the original text after it.
- The report redacts `evidence.request` (`redactDeep`, URLs via `redactUrl`) and shows it in the
  technical edition only (as built: the redacted request as one line of JSON; the test accepts any
  shape that shows the method, the URL and the redaction markers).
- Cover = everything before the first `<h2>` of the client HTML.
- `RULES` has an entry for every rule id the Starter run emits; group text fields are non-empty.
- `topIssues`: one entry per rule (and severity); `pages` = pages affected (not occurrences); ranking and the `run-suite` exclusion from `summary.tests` as decided by the lead (§P3.2).
- The form-validation section carries its case matrix as a `table` visual.

**In-app markup (frontend, UI expert)**
- Report root `.report-doc` with `data-edition="client|technical"` (the lead's stub contract), in the app as in exports.
- Dashboard: a **link or button** whose accessible name starts with `Report` / `Open report` /
  `View report`, shown once the report is ready, leading to `/runs/<id>/report`.
- Edition switch: a labelled **radio group** (`role="radio"`, names starting "Client" / "Technical")
  **or tabs** (`role="tab"`, same names, `aria-selected`). Choosing one updates `?edition=`; client
  may be the default with no parameter.
- Downloads: `<a>` elements with `href` `/api/runs/<id>/report?format=…[&edition=…]`; html/pdf links
  carry `edition`, and the client and technical views together offer all seven; the accessible
  name mentions the format (e.g. "PDF (client)", "Findings CSV"); `download=1` (or the `download`
  attribute) so a click downloads.
- A **Regenerate** button that POSTs to the report API.
- Branding form fields labelled **Client name**, **Prepared by**, **Intro…**, **Logo** (file input),
  submit button **Save** or **Save branding**; it may sit in a collapsed panel opened by a button or
  `<summary>` containing "Branding". Logo preview `<img>` with a `data:image/png` or `blob:` src.
  A logo over 200 kB is refused in the browser with visible text mentioning "200 kB" or "too large"
  (no request: a 400 would log a console error, which fails every e2e test).
- Theme control in the nav with an accessible name containing **Theme**: a `<select>` (System /
  Light / Dark), a radio or button group, a menu button with menu items, or one cycling button.
  `data-theme="light|dark"` on `<html>`; system = no attribute (or `system`). Applied by an inline
  head script before `<body>`; the light/dark body background is `--paper` (`#f6f6f3` / `#121417`).

## P3.6 How to run

```bash
npx vitest run --config vitest.acceptance.config.ts tests/acceptance/report*.test.ts
npx playwright test --config playwright.e2e.config.ts tests/e2e/report.spec.ts tests/e2e/theme.spec.ts
```

PDF text is extracted by `tests/acceptance/reportHelpers.ts` (zlib + ToUnicode CMaps, no new
package; checked against `pdftotext` on a Chromium PDF). Baselines: `docs/qa/BASELINE.md`.

---

# Phase 2 test plan (QA)

Owner: QA engineer. Covers the Phase 2 exit criterion from `PLAN.md` §13: *the "Starter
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
   `mutatingRequestsSent: 0` (PLAN.md §14 real-world smoke).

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

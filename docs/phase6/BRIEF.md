# Phase 6 brief: security (MVP level)

Site Explorer is an internal tool built at **MVP level** (PLAN.md §13–§14): working features, a
few focused tests each, one smoke run on the fixture. **Safety is tested strictly.** Read this
brief, `PLAN.md` (Status, §2.5, §6, §6.1), and `docs/phase2/BRIEF.md` for conventions, git and
ports (backend 3204, frontend 3202).

## Start (worktree base)

```bash
git merge --ff-only site-testing-main    # or: git reset --hard site-testing-main if you have no commits
ln -s /home/user/site_explorer/node_modules node_modules   # never npm install
```

Commit checkpoints often (usage limits can pause you). Never push; the lead merges.

## Scope (lead decision: auth checks split in two)

| id | risk | depends on | what |
|---|---|---|---|
| `auth-checks` | passive | discover (run must use a login session) | Every page and API/XHR URL seen while logged in, requested again **without** the session (plain GETs). A redirect to login, 401 or 403 means protected; a 2xx with real content means **exposed**; URLs that also loaded on an anonymous crawl count as public. |
| `idor` | **intrusive** | discover (+ flows optional) | Object URLs seen as user A (numeric/uuid ids in the path or query, from the crawl, flows and XHR) replayed with user B's session (option `secondProfile`). B getting A's content means **leaked**; 403/404/redirect means isolated. GET only. |
| `injection` | **intrusive** | extract | Harmless markers only: an XSS marker such as `<b data-qa-inj="…">` and a single quote for SQL errors. They go into URL query parameters and GET form fields; POST forms only when `ctx.safety.interactiveMode === "full"`. Report unescaped reflection, script execution (marker only; never run anything else), SQL error signatures and 5xx. |
| `rate-limits` | **intrusive** | extract | Login-like forms (a password field) and other POST forms the user selects: send N invalid attempts (option `attempts`, default 10, max 100) with dummy credentials. Throttled = 429, Retry-After, a captcha or lockout message, or a clear slowdown. A finding when nothing throttles. |

Intrusive actions already require the per-run opt-in and the typed hostname (the safety gate,
`src/lib/safety/gate.ts`). Nothing in these actions may bypass it.

## Contracts (lead-owned, on main)

- `src/lib/actions/results.ts`: `AuthChecksData`, `IdorData`, `InjectionData`, `RateLimitsData` (additive fields OK; mention them in your report).
- **Fixture** (`tests/fixtures/site.ts`, "Phase 6 security ground truth" comment):
  - **Two users:** `qa_session=demo-session` (Alice) and `demo-session-b` (Bob); `QA_SESSION_COOKIE_B` is exported.
  - **Auth checks:** `/qa/app/reports` is exposed when logged out; `/qa/app/api/me` returns 401 logged out.
  - **IDOR:** `/qa/app/orders/<id>` leaks to the other user; `/qa/app/invoices/<id>` is isolated.
  - **SQL error:** `/qa/sec/product?id=` gives one for a quote.
  - **XSS:** `/qa/app/echo` reflects unescaped; `/qa/app/search` escapes.
  - **Rate limits:** `/qa/sec/login` returns 429 from the 6th attempt; `/qa/app/login` has none.

## Backend developer

**Owns:** `src/lib/security/**`,
`src/lib/actions/builtin/{auth-checks,idor,injection,rate-limits}.ts` and their registration
in `builtin/index.ts`, `src/lib/report/rules.ts` (entries for the new rule ids),
`src/lib/report/model/catalog.ts` (method and methodology texts),
`tests/unit/{authChecks,idor,injection,rateLimits,securitySmoke}*.test.ts`.

- Reuse what exists: `authContextOptions` and the auth store (`src/lib/auth/`), guarded contexts and `RequestGuard`, `ctx.guard.check` before any click or submit, `redactUrl` / `redactText`, and the flows / XHR data from earlier actions.
- Requests go through Playwright `request.newContext()` (with or without the session) or guarded browser contexts.
- Rule ids (with `RULES` entries in calm, accurate client wording):
  - `auth-checks:exposed-when-logged-out` (serious)
  - `idor:cross-user-access` (critical)
  - `injection:reflected-unescaped` (serious)
  - `injection:sql-error` (serious)
  - `injection:server-error` (moderate)
  - `rate-limits:no-throttling` (moderate for login forms, minor otherwise)
- **Safety:**
  - Dangerous elements are never clicked or submitted.
  - `rate-limits` sends exactly N attempts per form, never real credentials.
  - Payloads are the harmless markers only.
  - Cookie values never appear in results, events or reports.
  - `requestsSent` is reported accurately.
- **Tests (MVP):** a few focused unit tests, plus ONE smoke test on the fixture with the intrusive opt-in and hostname confirmed, and profiles A and B imported. It asserts:
  - `/qa/app/reports` is exposed and `/qa/app/api/me` is protected;
  - orders leak and invoices don't;
  - echo is flagged and search isn't;
  - the product page gives `sql-error`;
  - `/qa/sec/login` is throttled at attempt 6 and `/qa/app/login` is flagged as not throttled;
  - `site.dangerousHits` is empty;
  - no `demo-session` string appears anywhere in the run folder.
- Also assert that a run with intrusive actions but **without** the opt-in is refused by `createRun`. The gate already does this; just cover it.

## Frontend developer

**Owns:** `src/app/page.tsx`, `src/app/runs/[runId]/page.tsx`, `src/components/**`,
`tests/fixtures/results/**`.

- **New run safety panel:** when intrusive actions are selected, list exactly what will be sent before the opt-in. For example:
  - "Injection: harmless markers into N URL parameters and GET form fields; POST forms only in full mode"
  - "Rate limits: up to `attempts` invalid login attempts per form"
  - "IDOR: replays user A's object URLs with login session B (GET only)"

  Keep the existing opt-in and the hostname confirmation.
- **Options:** a "Second login session" select for `idor` (lists auth profiles via `GET /api/auth-profiles`, excluding the "Log in with" profile).
- **Presets:** "Security (permission required)" = headers, auth-checks, idor, injection, rate-limits. Remove the built actions from `PLANNED`.
- **Result views:** simple tables for auth checks (URL, logged-in vs logged-out status, verdict), IDOR, injection and rate limits (attempt statuses and the point where throttling started).
- **Tests (MVP):** `tsc`, `next build`, and one quick Playwright check (mocked APIs are fine) of the safety panel summary and the four views.

## Definition of done

`npx tsc --noEmit` clean; `npx vitest run` green; smoke check passes; committed in your
worktree (attribution lines as in the Phase 2 brief); a short final report covering your branch,
commits, what works, what was left out and merge notes.

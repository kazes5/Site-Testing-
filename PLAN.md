# Site Explorer: Plan & Status

> The single, living plan for Site Explorer. **The Status section below is kept current**;
> sections 1–16 are the design; section 17 is the detailed progress log per phase. (Until
> 2026-12-01 this file was `PLAN_V2.md`; section numbers are unchanged. The original v1
> plan is in `docs/history/PLAN_V1.md`.)

## Status

*Last updated: 2026-12-04*

### Phases

| Phase | Scope | Status |
|---|---|---|
| 0 | Foundation: run engine, events, action registry, safety framework, per-run folders | ✅ Done |
| 1 | Mapping: discover, extract, site graph + exports, runs UI, CLI | ✅ Done |
| 2 | Starter tests: smoke, links, form validation, headers; AI plan → review → export suite → run suite; Settings | ✅ Done |
| 3 | Report: client and technical editions; HTML, PDF, JSON, CSV | ✅ Done |
| 4 | Flows, logins and input robustness | ✅ Done (MVP) |
| 5 | Non-functional: accessibility, performance, responsive & cross-browser, visual | ✅ Done (MVP) |
| 6 | Security: auth checks, IDOR, injection & XSS, rate limits | ✅ Done (MVP) |
| 7 | Maintenance & polish: map diffing, compare view | ⏳ Next — ready to start (MVP level) |

### Verification on `main` (Site-Testing repository)

| Suite | Result |
|---|---|
| Type check, production build | clean |
| Unit tests (`npm run test:unit`) | 316 passed |
| Acceptance tests (`npm run test:acceptance`) | 188 passed (the intrusive-action test now runs) |
| End-to-end browser tests (`npm run test:e2e`) | 24 / 24 passed; the run fails if the test site records any data-changing or dangerous request |
| Accessibility (axe) | 0 violations on every app page and dashboard tab (Phase 2 audit) and on both report editions (Phase 3); Phase 5 tabs audited (no serious/critical); Phase 4 and 6 views not separately audited (MVP) |

### Actions

| Status | Actions |
|---|---|
| ✅ Built | `discover`, `extract` (Phase 1) · `smoke`, `links`, `form-validation`, `headers`, `ai-plan`, `review`, `export-suite`, `run-suite` (Phase 2) · report built automatically after every run (Phase 3) · `flows`, `flow-tests`, `negative-paths`, `fuzz`, login sessions (Phase 4) · `a11y`, `performance`, `responsive`, `visual` (Phase 5) |
| ✅ Phase 6 | `auth-checks` (passive), `idor`, `injection`, `rate-limits` (intrusive: per-run opt-in + typed hostname) |
| ⏳ Phase 7 | `map-diff` |

### In progress now

Nothing — Phase 6 closed on 2026-12-04. Phase 7 (map diffing, compare view) starts when you give the go-ahead.

### Try it yourself

The README has a step-by-step guide ("Try it yourself"): run `npm run fixture` (the built-in
test site on http://127.0.0.1:4400/) and `npm run dev` (the app on http://localhost:3000),
then map a site, run Starter tests, open the report, and try logged-in flows with a login
session. To browse the code: clone https://github.com/kazes5/Site-Testing-.git and open the
folder in VS Code; the "Where things are" table in the README maps the folders.

### Next up

1. **Phase 7 (Maintenance & polish)** at MVP level: `map-diff` (compare a run's map with an earlier run of the same site: new, missing and changed pages, fields and flows; findings new / fixed / still present), a compare view, and a "Regression check after deploy" preset.
2. **Known limits from Phase 6** (accepted for MVP):
   - POST probes in `injection` and `rate-limits` don't send hidden fields (e.g. anti-forgery tokens), so such forms may reject every attempt; the report says so.
   - No ZAP / Burp integration (deferred until Docker or a local ZAP is available).
   - `idor` replays the ids it saw; it never guesses new ones.
   - `auth-checks` reloads pages in a browser to find API calls (more traffic; `findApiCalls: false` turns it off).
3. **Known limits from Phase 5** (accepted for MVP):
   - No Lighthouse: performance is measured in the page (TTFB, LCP, CLS, weight, requests); INP/TBT not measured.
   - Firefox and WebKit run only when installed (`npx playwright install firefox webkit`); otherwise responsive uses Chromium and says so.
   - The visual baseline is the latest earlier run of the same site with `visual` (or the `baselineRunId` option); there is no "mark as baseline" button.
   - Not built: responsive replay of flows at each size; the "Esc closes dialogs" keyboard check.
4. **Known limits from Phase 4** (accepted for MVP):
   - No scripted login or automatic re-login when a session expires mid-run; re-record the session.
   - Exported suites don't carry the login session, so exported flow tests on protected pages fail outside the app.
   - The map labels every node "anonymous" even on logged-in runs.
5. **Small open items** (from Phase 3): trailing-slash redirects not recorded as `finalUrl`; screenshots repeated as data URIs in the technical HTML; `react-dom/server` loaded at runtime by the report renderer; `@anthropic-ai/sdk` upgrade deferred.

### Plan change log

| Date | Change |
|---|---|
| 2026-12-04 | **Phase 6 done (MVP).** `auth-checks` (pages and APIs seen while logged in, requested again logged out), `idor` (user A's object URLs with user B's session), `injection` (harmless markers: unescaped reflection, SQL errors), `rate-limits` (exactly N invalid attempts per login form). Intrusive actions re-check the opt-in and hostname before sending anything. New run lists exactly what each intrusive action will send. Verified: unit 316, acceptance 188, e2e 24/24. |
| 2026-12-03 | **Phase 6 started** (MVP, two developers). Auth checks split into `auth-checks` (passive) and `idor` (intrusive); security ground truth added to the fixture. |
| 2026-12-02 | **Phase 5 done (MVP).** `a11y` (axe WCAG A/AA per page + keyboard pass), `performance` (TTFB, LCP, CLS, weight, requests; Core Web Vitals grades), `responsive` (phone/tablet/desktop in Chromium, plus Firefox/WebKit when installed), `visual` (pixelmatch against the latest earlier run, with masks); dashboard tabs and a Non-functional preset. Lighthouse deferred. Verified: unit 292, acceptance 187 + 1 skipped, e2e 24/24. Plan: `docs/superpowers/plans/2026-12-02-phase5-non-functional.md`. |
| 2026-11-30 | v2 plan written: selectable actions, live progress, detailed reports. Catalog based on your list: mapping, functional, robustness, non-functional, security, maintenance. |
| 2026-11-30 | Decisions: report for both audiences (two editions), local single-user tool, no staging (production-safe defaults), no Docker (ZAP deferred), Anthropic default. Intrusive tests and form submissions run when asked for per run, with the hostname confirmed. |
| 2026-11-30 | Phase 0 done. Form-submission opt-in also needs the hostname (tightening). |
| 2026-12-01 | Phase 1 done. Settings page moved from Phase 1 to Phase 2 (host labels only matter once interactive actions exist). |
| 2026-12-01 | Phase 2 run as a five-role team in parallel worktrees. New shared contracts: step format, per-action result types, soft ordering (`runsAfter`), action availability (`isAvailable`). |
| 2026-12-01 | Safety: the passive crawl no longer follows links matching the dangerous-action list (e.g. "Sign out"); found on the `/qa/` fixture during Phase 2. Form validation never lets deliberately invalid submissions through, even in full mode. |
| 2026-12-01 | This file renamed from `PLAN_V2.md` to `PLAN.md`; the v1 plan moved to `docs/history/`. All references in code and docs updated. |
| 2026-12-02 | **Hands-on testing made easy:** `npm run fixture` starts the built-in test site on port 4400 and prints the start URLs; the README has a "Try it yourself" guide covering every feature built so far. |
| 2026-12-02 | **Phase 4 done (MVP).** Login sessions (import, or record in a visible browser) used by every browser of a run; flow explorer (clicks, dialogs, UI states, network calls; dangerous actions skipped; read-only on production) merged into the map; flow tests (auto-derived and saved paths), negative paths (back, reload, double click, expired session), fuzzing (GET forms; POST only in full mode). Verified: unit 264, acceptance 181 + 1 skipped, e2e 23/23, plus a real logged-in run on the fixture app. |
| 2026-12-02 | **Phase 4 started** at MVP level with two developers; contracts and the `/qa/app/` fixture app committed. |
| 2026-12-02 | **Phase 3 done.** Reports in two editions (client, technical) and five formats (in-app, HTML, PDF, JSON, CSV) built automatically after every run; branding; theme toggle; carry-overs done (header grades, rule-catalog titles, shared result type, `finalUrl`, `test_result` event). Verified once at MVP level: unit 232, acceptance 181 + 1 skipped, e2e 23/23. |
| 2026-12-02 | **MVP level from now on (your decision):** it's an internal tool, so less testing effort. QA's Phase 3 work was wrapped up with what was already written; from Phase 4 on the team is smaller and testing follows the MVP policy (§14). Safety stays strictly tested. |
| 2026-12-01 | **Phase 3 started.** Defaults taken on the open questions: a system/light/dark theme toggle is built in Phase 3; the Anthropic SDK upgrade is deferred. Report contracts committed; reports are built automatically when a run finishes; branding logos limited to PNG/JPEG (SVG can carry script). |
| 2026-12-01 | **Phase 2 done.** Follow-ups merged: UI review items R1–R10 (map follows the theme and has a keyboard page picker, full ARIA tabs, keyboard-scrollable tables, state and status announcements); QA's strict safety teardown (any data-changing or dangerous request fails the e2e run) and gap tests (exported suite against a production host blocks every mutation path; review gate survives reload and restart; a Settings label changes a run's mode end to end). |

---

## 1. Goal

A web app where the user:
1. enters a URL (and optionally picks a saved **login session**),
2. **chooses actions** from a catalog: mapping, functional, robustness, non-functional,
   security and maintenance actions,
3. **watches live progress** per action (pages found, flows explored, tests passing or failing),
4. **browses results**: an interactive site/flow graph, findings tables, screenshots, test results,
5. **gets a detailed report** (in-app HTML, plus PDF, JSON, CSV and the map as JSON, Mermaid and Graphviz) for everything that ran.

### Key decisions
| Decision | Choice | Why |
|---|---|---|
| Rendering | **Playwright, headless by default**, with an optional *Watch* mode (headful, as in v1) | A plain fetch only sees the first page's static HTML. Playwright renders JS and is already a dependency. It also covers Chromium, Firefox and WebKit for cross-browser checks. |
| Crawler | Our own BFS on Playwright (extending `src/lib/crawler.ts`), not Crawlee, Katana or Scrapy | We need per-page DOM access for extraction and per-page hooks for checks. Crawlee's queue and autoscaling add little at our caps (≤ ~1,000 pages), and static crawlers miss JS-rendered pages. |
| Test engine | **One step format** (§5.3), run in-process for live progress **and** compiled into an exportable Playwright suite | We write the test once, then watch it live in the app and run the same tests in CI. |
| Findings | One `Finding` shape for every action | Generic tables, severity roll-ups, report and diffing. |
| Safety | Risk tiers + permission attestation + dangerous-action guard (§6) | Automatic interaction can trigger "Delete" or "Submit order", and active security tests need permission. |
| Storage | JSON files per run under `data/runs/<runId>/`, no DB | Same as v1. Inspectable. Local single-user tool. |

---

## 2. Action catalog

Each action has a **risk tier**, which drives the safety gates in §6:
🟢 *passive* (only reads pages) · 🟡 *interactive* (clicks, fills and submits forms) · 🔴 *intrusive* (attack payloads, request bursts; only on sites you own or have permission to test).

If you select an action, its prerequisites are added automatically (locked, with a "required by X" tooltip).

### 2.1 Discovery & mapping
| ID | Action | Tier | Depends on | What it does | Output |
|---|---|---|---|---|---|
| `discover` | **Discover pages** | 🟢 | none | 1) fetch `/robots.txt` (read `Sitemap:` lines; optionally obey `Disallow`), 2) fetch `/sitemap.xml` and sitemap indexes, gzip included, 3) BFS-crawl links from the homepage plus the sitemap URLs with a rendering browser. URL templating (`/product/123` → `/product/:id`) with N samples per template stops the map from blowing up. Each page records where it was found: sitemap, robots, link or flow. | page nodes, `sitemap.json`, screenshots |
| `extract` | **Extract fields, buttons & actions** | 🟢 | discover (runs during the crawl) | Queries `input, select, textarea, button, a, form, [role=button]` and records **label** (label/aria/placeholder), **type**, **name**, **required**, constraints (`pattern`, `min/max`, `minlength/maxlength`, `autocomplete`, select options), and each **form's `action` + `method`** with its fields. It builds robust locators (role + name first, CSS as fallback) and marks *global* elements (nav/footer present on more than 50% of pages). | `FormRecord[]`, `ElementRecord[]` per page |
| `flows` | **Capture flows (state graph)** | 🟡 | discover, extract | For each page/state, performs each safe action: clicks buttons and links, and fills and submits forms with **dummy data** (§5.2). It records the **URL change, modal/dialog opened, DOM state change, and XHR/fetch calls** (method, URL, status, redacted). This builds a **state graph: page → action → next page/state**, with modals and other non-URL states as their own nodes. Global elements are tried once, not on every page. | `graph.json` (nodes + edges), `map.mmd`, `map.dot` |

**Login (not an action, a run setting):** an *Auth profile* is a stored Playwright
`storageState` (cookies + localStorage). The run can crawl **as anonymous, as an
authenticated user, or both** (both is needed for auth checks). See §7.

### 2.2 Functional tests
| ID | Action | Tier | Depends on | Checks |
|---|---|---|---|---|
| `smoke` | **Smoke** | 🟢 | discover | Every mapped page loads with no 4xx/5xx on the main document, no uncaught JS errors or console errors, and no failed/4xx/5xx sub-resources. Mixed content is flagged. |
| `links` | **Link checks** | 🟢 | discover, extract | Every internal link resolves. External links are optional (HEAD, falling back to GET, low concurrency, per-host rate limit, cached). Reports broken links, redirect chains > 1 hop, and https→http downgrades, each with its "found on" pages. |
| `form-validation` | **Form validation** | 🟡 | extract | Per form: empty submit, each required field left blank, wrong formats (bad email/URL/number/date), boundary lengths (minlength−1, maxlength, maxlength+1) and min/max ±1. Asserts that an error is shown (`validity`/`:invalid`, `aria-invalid`, visible error text near the field) and that the invalid submit **did not** navigate or send a mutating request. A valid submit is optional (🟡 extra confirmation). |
| `flow-tests` | **Flow tests** | 🟡 | flows | Runs end-to-end paths such as signup → login → checkout, and checks each step lands on the expected page/state. Paths come from (a) user-picked paths in the graph view, (b) auto-suggested paths (shortest path from home to each form-submit edge), and (c) optional LLM suggestions from the graph. |

### 2.3 Input robustness
| ID | Action | Tier | Depends on | Checks |
|---|---|---|---|---|
| `fuzz` | **Fuzzing** | 🟡 | extract | Feeds every text-like field: very long strings (1k/10k), emoji, combining/RTL/zero-width unicode, special characters (`<>"'&;\`%{}`), whitespace-only, leading/trailing spaces. Flags 5xx responses, uncaught JS errors, the payload rendered **unescaped**, layout breakage (overflow), and hangs. |
| `negative-paths` | **Negative paths** | 🟡 | flows | Double-click on submit (detects **duplicate mutating network calls**), back button mid-flow, refresh mid-flow, and **expired session** (clear cookies mid-flow → expect a clean redirect to login, not an error page or stale data). |

### 2.4 Non-functional
| ID | Action | Tier | Depends on | Checks |
|---|---|---|---|---|
| `a11y` | **Accessibility** | 🟢 | discover | `@axe-core/playwright` per page (WCAG A/AA/AAA tags; contrast and labels included). Plus a **keyboard pass**: tab through the page, check that every interactive element is reachable, the focus indicator is visible, there are no focus traps, and Esc closes modals. |
| `performance` | **Performance** | 🟢 | discover | **Lighthouse** per page (capped at N pages, mobile/desktop preset) for load metrics and **Core Web Vitals** (LCP, CLS, TBT/INP proxy). Also cheap in-crawl metrics (TTFB, page weight, request count) for every page. |
| `responsive` | **Responsive & cross-browser** | 🟢/🟡 | discover (+ flows if flows are selected) | Loads every page, and optionally replays the selected flows, at **phone / tablet / desktop** sizes in **Chromium, Firefox and WebKit**. Flags horizontal overflow, JS errors in specific browsers, and flows that fail in only some browsers. Saves a screenshot grid. |
| `visual` | **Visual regression** | 🟢 | discover | Compares each page's screenshot with a **baseline run** (a previous run of the same site, marked "baseline" by the user, e.g. the last release) using `pixelmatch`. The diff threshold and masks for dynamic regions (carousels, dates) are configurable. Outputs side-by-side and diff images. |

### 2.5 Security (🔴 only on your own site or with permission; see §6)
| ID | Action | Tier | Depends on | Checks |
|---|---|---|---|---|
| `headers` | **Headers & cookies** | 🟢 | discover | HTTPS everywhere, HSTS, CSP (present and not trivially `unsafe-inline *`), X-Frame-Options/frame-ancestors, X-Content-Type-Options, Referrer-Policy, and cookie `Secure`/`HttpOnly`/`SameSite`. It's passive, so it's allowed everywhere. |
| `auth-checks` | **Auth checks** | 🔴 | discover with *both* anonymous and authenticated crawls | (a) Pages and API calls seen only when logged in are requested **logged-out**; anything other than a redirect to login, a 401 or a 403 is a finding. (b) With **two auth profiles** (user A, user B), user A's object URLs and API calls (IDs in path or query) are replayed with B's session; a successful response with A's data is a finding (IDOR). |
| `injection` | **Injection & XSS** | 🔴 | extract (+ flows for API calls) | **v2 uses built-in light checks only** (no Docker available): a unique, harmless reflected-XSS marker payload per field (detects unescaped reflection or script execution in a page we watch) and SQL error-signature detection on `'`/`"` payloads. A **Burp/ZAP export** (HAR + URL list) is offered for manual testing. *Later:* if `ZAP_API_URL` is configured (Docker, or a local ZAP desktop install), the browser is proxied through ZAP for a passive scan, then an active scan runs and the alerts are imported. |
| `rate-limits` | **Rate limits** | 🔴 | extract | Sends N rapid attempts (default 20, max 100, per run confirmation) to the login form and other submit forms using **invalid** credentials/dummy data. Checks whether they're throttled (429, CAPTCHA, lockout message, increasing latency). |

### 2.6 Maintenance
| ID | Action | Tier | Depends on | Checks |
|---|---|---|---|---|
| `map-diff` | **Map diffing** | 🟢 | discover (+ extract, flows if present) | Compares this run's map to the previous (or a chosen) run of the same site: **new, missing and changed pages**, **added/removed/changed fields** (type, required, name), changed form action/method, and new or broken flow edges. Also diffs findings (new / fixed / still present) using stable finding IDs. |

### 2.7 Test suite export (v1 stages, kept)
| ID | Action | Tier | Depends on | What it does |
|---|---|---|---|---|
| `ai-plan` | **AI-suggested test cases** | 🟢 | extract | v1 analyzer (screenshot + elements → test cases), now also given the forms and graph. Anthropic or OpenRouter. |
| `review` | **Review** (gate) | none | ai-plan | Pauses the run; the user edits and approves the cases (v1 plan editor). |
| `export-suite` | **Export Playwright suite** | 🟢 | any test action | Compiles the step-format tests from smoke, links, form validation, flow tests, fuzz, negative paths, a11y (axe), visual and the approved AI cases into a runnable `.spec.ts` suite + `playwright.config.ts` + baselines, downloadable as a zip, for CI. |
| `run-suite` | **Run exported suite** | depends on included tests | export-suite | Runs the exported suite with `npx playwright test` (v1 run-tests, now per run) to confirm it passes outside the app. |

### 2.8 Presets
- **Map only:** discover, extract, flows
- **Starter tests (recommended first):** discover, extract, smoke, links, form-validation, headers
- **Functional + flows:** starter + flows, flow-tests, negative-paths
- **Non-functional:** discover, a11y, performance, responsive, visual
- **Security (permission required):** headers, auth-checks, injection, rate-limits
- **Regression check after deploy:** discover, extract, flows, map-diff, visual, smoke

---

## 3. Architecture

```
 Browser (Next.js UI)                        Next.js server (one Node process)
 ┌───────────────────────┐ POST /api/runs    ┌──────────────────────────────────┐
 │ New run: URL, auth    │──────────────────►│ RunManager (singleton)            │
 │ profile, action picker│                   │  queue · DAG resolve · safety gate│
 ├───────────────────────┤ SSE events?since  │  AbortController per run          │
 │ Run dashboard         │◄──────────────────│                                   │
 │  timeline · graph ·   │                   └───────┬──────────────────────────┘
 │  findings · tests     │ POST cancel/retry/        │ RunEvent → events.ndjson
 ├───────────────────────┤      review/approve       ▼
 │ Report + exports      │◄── GET report     ┌───────────────────────────────────┐
 └───────────────────────┘                   │ Engines                            │
                                             │  Crawler + page collectors (PW)    │
                                             │  Flow explorer (state graph)       │
                                             │  Step interpreter (tests)          │
                                             │  Lighthouse · axe · pixelmatch     │
                                             │  ZAP client (optional, external)   │
                                             │  LLM analyzer (optional)           │
                                             │  Suite compiler → .spec.ts         │
                                             └───────┬───────────────────────────┘
                                                     ▼
                       data/runs/<runId>/…  →  ReportBuilder → report.json → HTML/PDF/CSV
```

- It stays one Next.js app with no separate server. A `globalThis` singleton holds the RunManager so it survives dev hot reloads.
- **The engines are plain TS modules in `src/lib/`** that the web UI doesn't need. A thin CLI (`npm run map -- <url> --actions smoke,links --out map.json`) uses the same RunManager, so it works without the UI and later in CI.

### 3.1 Run lifecycle
`queued → running → (awaiting_input ⇄ running) → completed | completed_with_errors | failed | cancelled | interrupted`

Each action moves through `pending → running → succeeded | failed | skipped | cancelled` (or `awaiting_input` for gates).
A failed action skips the actions that depend on it, and the actions that don't keep running.
If the server restarts, runs that were `running` become `interrupted` and get a **Resume**
button, which restarts from the first unfinished action.

### 3.2 Execution phases
1. **Pre-flight:** validate the URL; follow redirects to the final origin; check the safety gate (§6); load the auth profile and check the session is still valid (e.g. a known logged-in-only page doesn't redirect to login).
2. **Crawl phase:** `discover` with the page collectors attached (`extract`, `smoke`, `a11y`, `headers`, in-crawl perf metrics, visual screenshots). This is **one page visit for many checks**. It runs once per identity (anonymous and/or authenticated).
3. **Exploration phase:** `flows` builds the state graph.
4. **Test phase:** site-level actions in topological order (`links`, `form-validation`, `flow-tests`, `fuzz`, `negative-paths`, `performance`, `responsive`, `visual` diff, security actions, `map-diff`, `ai-plan` → `review` gate → `export-suite` → `run-suite`).
   They run one at a time in v2.0. Browser-free work (external link HEADs, LLM calls, ZAP polling) can overlap later.
5. **Report:** always last; regenerated if any action is retried.

---

## 4. Core interfaces (`src/lib/actions/`)

```ts
type RiskTier = "passive" | "interactive" | "intrusive";

interface ActionDefinition<Options = unknown, Result = unknown> {
  id: ActionId;
  label: string;
  description: string;
  category: "Mapping" | "Functional" | "Robustness" | "Non-functional" | "Security" | "Maintenance" | "Suite";
  kind: "foundation" | "page-collector" | "site" | "gate";
  risk: RiskTier;
  dependsOn: ActionId[];
  requires?: ("auth-profile" | "two-auth-profiles" | "baseline-run" | "previous-run"
             | "llm" | "zap" | "firefox" | "webkit")[];   // picker shows why an action is unavailable
  defaultOptions: Options;
  optionsSchema: OptionField[];                     // auto-generated options form
  estimate?(ctx: EstimateContext, o: Options): { seconds?: number; requests?: number; llmCalls?: number };
  collector?(o: Options): PageCollector;            // page collectors
  run?(ctx: ActionContext, o: Options): Promise<Result>;  // site actions / gates
  summarize(r: Result): ActionSummary;
}

interface PageCollector {
  beforeNavigate?(page: Page, ctx: PageContext): Promise<void>;  // listeners, init scripts
  afterLoad(page: Page, ctx: PageContext): Promise<void>;        // DOM reads, axe, metrics
  finalize(): Promise<unknown>;
}

interface ActionContext {
  runId: string; runDir: string; actionDir: string; seedUrl: string; origin: string;
  identity: "anonymous" | "authenticated" | { profile: string };
  signal: AbortSignal;
  emit(e: ActionEventPayload): void;            // progress, log, finding, test result
  artifact<T>(id: ActionId): T;                 // other actions' results
  newContext(opts?: { profile?: string; browser?: "chromium" | "firefox" | "webkit";
                      device?: string }): Promise<BrowserContext>; // guard installed (§6)
  guard: SafetyGuard;
}

interface ActionSummary {
  status: "succeeded" | "failed" | "skipped";
  score?: number;                                // 0–100 where meaningful
  metrics: { label: string; value: string | number; tone?: "good" | "warn" | "bad" }[];
  findingCounts: Record<Severity, number>;
  tests?: { passed: number; failed: number; skipped: number };
}
```

### 4.1 Findings
```ts
type Severity = "critical" | "serious" | "moderate" | "minor" | "info";
interface Finding {
  id: string;            // stable hash(actionId, ruleId, urlTemplate, locator), used for diffs
  actionId: ActionId;
  ruleId: string;        // "smoke:http-5xx", "axe:color-contrast", "form:required-not-enforced", "sec:missing-hsts"
  severity: Severity;
  title: string; description: string; recommendation: string; helpUrl?: string;
  pageId?: string; url?: string; locator?: string; flowId?: string; browser?: string; device?: string;
  evidence?: { screenshot?: string; snippet?: string; request?: RedactedRequest; value?: string | number };
  occurrences?: number;
}
```

### 4.2 Run events (one SSE stream, persisted to `events.ndjson`, replayable with `?since=<seq>`)
`run_status`, `action_status`, `action_progress {done,total,message}`, `page_found`,
`page_captured`, `state_discovered`, `edge_discovered`, `action_skipped_dangerous`,
`test_result`, `finding`, `log`, `awaiting_input`, `action_summary`, `report_ready`.

A refresh, a second tab or a reconnect catches up exactly. Overall progress is a weighted
sum of each action's `done/total`. ETA comes from measured per-unit time.

---

## 5. Site map & flow model

### 5.1 Data model (`graph.json`, a superset of v1's `sitemap.json`)
```ts
interface SiteGraph {
  runId: string; seedUrl: string; origin: string; createdAt: string;
  sources: { robotsTxt?: RobotsInfo; sitemaps: string[] };
  nodes: GraphNode[];
  edges: GraphEdge[];
}

interface GraphNode {
  id: string;
  kind: "page" | "modal" | "state";        // modal/state = same URL, different UI state
  url: string; urlTemplate: string;         // "/product/:id"
  title: string; status: number;
  identity: "anonymous" | "authenticated";
  foundVia: ("sitemap" | "robots" | "link" | "flow")[];
  depth: number;
  screenshot: string;
  domSignature: string;                     // hash of the interactive-element set (state identity)
  forms: FormRecord[];
  elements: ElementRecord[];
}

interface FormRecord {
  id: string; locator: string; name?: string;
  action: string; method: "GET" | "POST" | string; enctype?: string;
  fields: FieldRecord[];
  submitLocator?: string;
}

interface FieldRecord {
  locator: string; label: string | null; name: string | null;
  type: string;                             // text, email, password, checkbox, select, textarea…
  required: boolean;
  constraints: { pattern?: string; min?: string; max?: string; minLength?: number; maxLength?: number;
                 step?: string; autocomplete?: string; options?: string[] };
}

interface ElementRecord {                   // buttons, links, [role=button]
  kind: "link" | "button" | "input" | "select" | "textarea" | "form" | "other";
  label: string | null; locator: string; href?: string; type?: string;
  global: boolean;                          // nav/footer repeated across pages
}

interface GraphEdge {
  id: string; from: string; to: string;
  action: { kind: "click" | "submit" | "navigate"; locator: string; label: string | null;
            input?: Record<string, string> };       // dummy data used (no secrets)
  result: { urlChanged: boolean; modalOpened: boolean; domChanged: boolean;
            network: RedactedRequest[]; durationMs: number; error?: string };
  status: "explored" | "skipped-dangerous" | "skipped-limit" | "failed";
}
```

### 5.2 Flow exploration algorithm (`src/lib/flows/explorer.ts`)
1. Seed the frontier with every page node from `discover`.
2. For each state, list candidate actions: buttons, `[role=button]`, links not already
   covered by the crawl, and forms. Global elements are tried once per site.
   Candidates matched by the **dangerous-action guard** (§6) are recorded as `skipped-dangerous` edges.
3. To perform an action: **restore the state** (navigate to the URL in a fresh page with the same
   identity, then replay the edge path if it's a modal or other non-URL state). Then click,
   or fill and submit. Wait for the page to settle (network idle with a cap, DOM mutation quiet period).
4. **Observe**: URL change → page node (new or existing by URL template). A visible `role=dialog`,
   `aria-modal` or new fixed overlay → modal node. A changed `domSignature` → state node.
   XHR/fetch calls are captured from `page.on("request"/"response")`.
5. Add the edge, enqueue new states, and stop at `maxFlowDepth`, `maxActionsPerState`,
   `maxStates` and the time budget.
6. **Dummy data generator** (`src/lib/flows/dummyData.ts`): picks values by type, name or
   autocomplete. For example, `email` gets `qa+<runId>@example.com`, phone numbers are
   valid-format fakes, numbers fall inside min/max, passwords are strong, required checkboxes
   are ticked, and selects take the first non-empty option. A **per-site fixture file** can
   override fields by name or label (e.g. a real zip code or coupon code). That partly covers
   "pages that need real data".

### 5.3 Step format (shared by the in-app runner and the exported suite)
```ts
type Step =
  | { op: "goto"; url: string } | { op: "click"; locator: string } | { op: "fill"; locator: string; value: string }
  | { op: "select" | "check" | "press"; locator: string; value?: string }
  | { op: "back" | "reload" | "clearCookies" }
  | { op: "expectUrl"; template: string } | { op: "expectVisible" | "expectHidden"; locator: string }
  | { op: "expectText"; locator: string; text: string } | { op: "expectStatus"; max: number }
  | { op: "expectNoConsoleErrors" } | { op: "expectInvalid"; locator: string }
  | { op: "expectNoRequest"; method: string; urlPattern: string } | { op: "screenshot"; name: string };

interface GeneratedTest { id: string; actionId: ActionId; title: string; pageId?: string; flowId?: string;
                          tags: string[]; steps: Step[] }
```
`src/lib/steps/interpreter.ts` runs the steps live, step by step, emitting events and taking a
screenshot when a step fails. `src/lib/steps/compiler.ts` emits the same steps as Playwright
code; this generalizes v1's `testGenerator.ts`. Keeping one source avoids drift between what
the app reports and what CI runs.

### 5.4 Map outputs
- `graph.json`: the full model above.
- `map.mmd` (Mermaid flowchart): grouped into subgraphs by top-level path section. It's
  truncated to the top N nodes for readability (full detail stays in JSON/DOT).
- `map.dot` (Graphviz): every node and edge, for rendering with `dot -Tsvg`.
- **In-app graph view:** **Cytoscape.js** (handles hundreds of nodes, with layouts and
  filtering). You can filter by section, identity, node kind and edge status. Click a node to
  see its screenshot, fields and forms. Click an edge to see the action, dummy data and
  network calls. Select a path to save it as a **flow** for `flow-tests`.

---

## 6. Safety & permission

**Permission:** only test sites you own or have permission to test. Crawling other people's sites may violate their terms.

1. **Permission attestation:** every run needs an "I own this site or have permission to
   test it" checkbox. The attestation (who, when, which tiers) is stored in `run.json` and
   printed in the report.
2. **Risk-tier gates:**
   - 🟢 passive: attestation only.
   - 🟡 interactive: attestation, plus a warning banner that recommends a **staging copy**,
     plus the dangerous-action guard (always on).
   - 🔴 intrusive: **runs whenever you ask for it**, on any host, production included. "Asking"
     means an explicit opt-in per run: you select the 🔴 action(s), tick *"Run intrusive
     tests against this site"*, and type the hostname to confirm. Nothing intrusive ever runs
     from a preset alone or without that confirmation, and the opt-in doesn't carry over to
     the next run (re-run asks again). Request caps still apply (rate-limit default 10, max 100).
3. **Dangerous-action guard** (`src/lib/safety/guard.ts`), applied to every click and submit
   from every engine. It skips any element whose label, href or form action matches a
   configurable denylist: *delete, remove, destroy, cancel (subscription/order/account),
   unsubscribe, deactivate, close account, pay, purchase, buy now, place order, submit order,
   confirm order, checkout/complete, transfer, send money, withdraw, log out, sign out*. There
   is also a per-run allowlist and extra denylist, and per-element "never click" overrides set
   from the graph view. Skipped elements appear as `skipped-dangerous` edges, so the map shows
   what was *not* explored.
4. **Mutating-request guard:** in 🟡 *safe mode* (the default), Playwright `route()`
   interception **aborts** non-GET requests unless (a) they come from a form submit the
   guard allowed, and (b) they're same-origin. Off-origin POSTs (payments, third-party
   writes) are always aborted. Analytics beacons are aborted too, which is harmless.
5. **Politeness:** per-host concurrency of 1 by default, a configurable delay between
   requests, an optional robots.txt `Disallow` honour, and a clear User-Agent string with an
   opt-out to use the default.
6. **Secrets hygiene:** auth profiles live in `data/auth/` (gitignored). Cookie values,
   `Authorization` and `Set-Cookie` headers, and password field values are **redacted** in
   events, the graph, logs and the report. Dummy data only uses `example.com` addresses.

### 6.1 No staging environment: production-safe defaults
There's no staging copy, so every real target is treated as **production** unless you mark
its host as `staging` or `demo` in Settings. On a production host:
- 🟢 **passive** actions run normally (mapping, extract, smoke, links, a11y, performance, responsive pages, visual, headers, map-diff).
- 🟡 **interactive** actions run in **read-only mode**:
  - `flows` clicks links, buttons, tabs and modals, but **doesn't submit forms**. Forms are mapped, not exercised.
  - `form-validation` runs only the **invalid** cases (empty, required, wrong format, boundaries). Those are caught client-side, and the mutating-request guard aborts any request that does get through. Valid submits are disabled.
  - `fuzz` types into fields and checks client-side behaviour, but any submit is aborted.
  - `negative-paths` is limited to back, refresh and expired session on read-only flows.
  - `flow-tests` runs only flows that contain no submit edges.
- **Full interactive mode on request:** a per-run *"Allow form submissions on this site"*
  opt-in, confirmed by typing the hostname (as for intrusive tests), lifts read-only mode. Valid form submits, fuzz submits and submit-containing flows
  then run, still under the dangerous-action guard.
- 🔴 **intrusive** actions (`injection`, `rate-limits`, and the IDOR part of `auth-checks`)
  are **off by default and run when you ask for them**, through the per-run opt-in and
  hostname confirmation in §6. On a production host the confirm dialog also lists exactly
  what will be sent (payload types, number of requests, which forms). These safeguards stay
  on even when you've opted in:
  - **Harmless payloads only:** unique XSS marker strings and quote characters for SQL
    error detection. No destructive SQL, no stored payloads beyond the marker, no file
    uploads, no DoS-level volume.
  - The **dangerous-action guard stays active**. You can lift it only per element, from the
    graph view, and only for that run.
  - Request caps and per-host pacing still apply.
  - A **Stop** button aborts immediately (closes the browser and cancels in-flight requests).

  The logged-out half of `auth-checks` (plain GETs) is treated as 🟢 and always allowed.
- Full interactive and intrusive behaviour is developed and verified against the **local
  fixture app** (§14) and a **public test demo** (ParaBank, which is built to be tested),
  marked `demo`.

When the target is production, the report says so and lists which checks ran in read-only
mode. If intrusive tests or form submissions ran, it shows a prominent notice: *"Intrusive
tests were run against production at the user's request on <date>"*, with the confirmed
hostname and the opt-ins used.

**Known limits** (also printed in every report): fully automatic mapping misses pages that
need real data, multi-step flows with business conditions, and hidden states (feature flags,
time-based UI). Auto-generated flows show what the app *does*, not what it *should* do, so
flow expectations still need human review. The guard reduces the risk of destructive
actions but can't eliminate it.

---

## 7. Authentication (auth profiles)

Managed on a Settings → **Auth profiles** page. There are 3 ways to create a profile:
1. **Record login:** opens a headful browser at the login URL. You log in by hand and click
   *Save session*, which calls `context.storageState()`. This is the most reliable and works
   with MFA and SSO.
2. **Import:** upload a Playwright `storageState.json`, or paste cookies (name/value/domain).
3. **Scripted login:** login URL + username/password selectors + credentials taken from
   env vars (never stored in the profile). This lets the app **re-login automatically**
   when a session expires mid-run.

At run time, a profile is attached to each identity. **Session-expiry detection**: if a
logged-in crawl lands on the login URL pattern, the app re-logs in with the scripted login,
or pauses the run (`awaiting_input`: "session expired"). Logout links and buttons are
on the denylist by default, so the crawler doesn't log itself out. `auth-checks` IDOR mode
needs **two profiles** (user A and user B).

---

## 8. Storage layout (per run; nothing shared between runs)

```
data/
  settings.json                    # host labels (production/staging/demo), defaults, denylist additions
  auth/<profile>.json              # storageState (gitignored, never in reports)
  fixtures/<host>.json             # per-site dummy-data overrides
  runs/<runId>/
    run.json                       # url, actions + options, identities, attestation, statuses, timings
    events.ndjson
    graph.json  sitemap.json  map.mmd  map.dot
    screenshots/<identity>/<nodeId>.png
    actions/<actionId>/result.json # { summary, findings, tests?, data }
    actions/<actionId>/…           # assets: diffs, lighthouse JSON, responsive grid, ZAP alerts
    suite/                         # exported Playwright project (+ suite.zip)
    suite-results/                 # run-suite JSON report, traces, failure screenshots
    report/report.json  report.html  report.pdf  findings.csv  tests.csv
```

**v1 fix carried over:** `playwright.config.ts` is hard-wired to `./generated-tests` and
`data/last-run-results.json`, which are shared by every run. In v2 the exported suite has
its own config inside `suite/`, so runs never mix.

---

## 9. API

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/actions` | Catalog: label, category, tier, deps, options schema, availability and the reason it's unavailable |
| POST | `/api/runs` | `{ url, actions:[{id,options}], identities, settings:{ headless, maxPages, maxDepth, maxStates, include/exclude, delayMs, respectRobots, browsers, devices }, attestation, confirmHost? }` → `{ runId }` (zod-validated, DAG resolved, safety gate checked) |
| GET | `/api/runs` · `/api/runs/:id` | History · run state |
| GET | `/api/runs/:id/events?since=N` | SSE with replay |
| POST | `/api/runs/:id/cancel` · `/resume` · `/rerun` | Lifecycle |
| POST | `/api/runs/:id/actions/:actionId/retry` | Retry one action (and the ones after it) |
| POST | `/api/runs/:id/review` | Approve the edited AI cases, which resumes the run |
| POST | `/api/runs/:id/baseline` | Mark the run as the visual/map baseline for its host |
| GET | `/api/runs/:id/graph?format=json\|mermaid\|dot` | Map exports |
| GET | `/api/runs/:id/actions/:actionId` | Action result |
| GET | `/api/runs/:id/files/[...path]` | Screenshots and assets, resolved **inside** the run dir. This replaces `/api/screenshot?path=<absolute>`, whose `startsWith(root)` check also lets a sibling folder such as `data/runs-x` through. |
| GET | `/api/runs/:id/report?format=html\|pdf\|json\|csv` | Report exports |
| GET | `/api/runs/:id/suite.zip` | Exported Playwright suite |
| DELETE | `/api/runs/:id` | Delete the run |
| CRUD | `/api/auth-profiles`, `/api/auth-profiles/record` | Auth profiles (record = headful login session) |
| GET/PUT | `/api/settings` | Host labels, defaults, denylist |

The v1 routes (`/api/explore`, `/api/analyze`, `/api/generate-tests`, `/api/run-tests`,
`/api/screenshot`) are removed once their logic lives in actions.

---

## 10. UI

The current 401-line `src/app/page.tsx` is split into components and routes:

- **`/` New run:** URL field (http/https only, with a "redirects to …" hint), **identity**
  selector (anonymous / profile / both), the **action picker** (category sections, a card per
  action showing its tier badge, a "requires" badge such as *needs auth profile*, *needs
  baseline* or *needs ZAP*, and an ⚙ options expander), **presets**, crawl settings (max
  pages/depth/states, include/exclude, delay, robots, Watch mode, browsers, devices), the
  **safety panel** (attestation; staging warning and an optional "allow form submissions" opt-in
  for 🟡; the intrusive opt-in, payload/request summary and hostname confirm for 🔴), and an estimate ("~40 pages · ~300 actions · ~1,200 requests · ~6 min").
  Then **Start**.
- **`/runs/:id` Run dashboard:** header (status, elapsed time/ETA, overall progress,
  Cancel/Resume/Re-run/Report). An **action timeline** rail shows per-action progress and its
  headline result. Tabs:
  - *Overview:* live counters, a live findings feed, and failing tests.
  - *Map:* the Cytoscape graph growing live, with node and edge details and flow selection.
  - *Pages:* a table of URL, status, fields, forms and issues, with screenshots.
  - *One tab per action:* a generic findings table (filter by severity, page, rule, browser)
    plus an action-specific view: form-validation matrix, flow step timeline, Lighthouse
    scores, responsive grid, visual diff slider, ZAP alerts, map-diff changes, and the v1 test
    plan editor and test result drill-down.
  - *Log.*
- **`/runs` History:** filter by host; open, re-run, set baseline, compare two runs (opens the map-diff view), delete.
- **`/runs/:id/report`:** report view with downloads.
- **`/settings`:** host labels (production/staging/demo), auth profiles, denylist, dummy-data fixtures, LLM/ZAP status.

Design: one CSS-variables theme with light and dark modes. Charts are inline SVG (score
dials, severity bars), so there's no chart library. Cytoscape is the only heavy UI dependency.
This also covers v1's open step 8 (design pass).

---

## 11. Report

Built from `report.json`, which is the single source for every format.

1. **Cover:** URL → final origin, date, duration, identities, actions + options, crawl
   settings, **permission attestation**, tool version.
2. **Executive summary:**
   - scores per category (Functional, Robustness, Accessibility, Performance, Security)
   - test totals (passed/failed)
   - findings by severity
   - the **top 10 issues** (severity × pages affected)
   - a short narrative, generated from a template, or written by the LLM when a key is set and labelled as such
3. **Site map:** discovery sources (robots/sitemap/crawl/flows), page counts, the **graph
   image** (Cytoscape snapshot rendered headless), a page table, skipped dangerous actions,
   and the map-diff summary if it ran.
4. **One section per executed action** in catalog order: what it checks, key metrics, test
   results, findings grouped by rule with affected pages, evidence (screenshots, redacted
   requests), recommendations, and the action-specific visuals.
5. **Per-page appendix:** screenshot, fields/forms inventory, and every finding on that page.
6. **Methodology & limits:** §6 known limits, live-site caveats, automated a11y covering
   roughly 30–40% of WCAG, and the scope of security tests.

**Formats:**
- **HTML:** self-contained, React `renderToStaticMarkup`, CSS inlined, downscaled JPEG data URIs.
- **PDF:** the same HTML printed with Playwright `page.pdf()` (A4, URL and page numbers in the
  footer). No new dependency.
- **JSON:** `report.json`.
- **CSV:** `findings.csv` and `tests.csv`.
- **Map:** JSON / Mermaid / DOT.
- **Suite:** zip.

**Two editions of the same report** (decided: the audience is both):
- **Client edition:** plain language, no selectors or rule IDs. Every rule has a
  `plainTitle`, a one-paragraph *what this means / why it matters* text and a business-impact
  line, stored with the rule definition. It has scores, the top issues, before/after
  (map-diff) and a prioritized action list. Optional branding is set per report: client
  name, logo, "prepared by", and an intro paragraph.
- **Technical edition:** everything. Selectors, rule IDs, redacted requests, steps, stack
  traces, the per-page appendix and the suite export link.

Both are generated from the same `report.json` and are available in HTML and PDF. The
in-app report view has an edition switch. CSV/JSON exports are technical only.

---

## 12. Dependencies

| Package | For |
|---|---|
| `playwright` (existing) + `npx playwright install firefox webkit` | rendering; cross-browser |
| `@axe-core/playwright` | a11y |
| `lighthouse` (run with Playwright's Chromium via `chrome-launcher`) | performance |
| `pixelmatch`, `pngjs` | visual regression |
| `fast-xml-parser` (+ Node `zlib`) | sitemap.xml / .gz |
| `cytoscape` | graph view + report graph image |
| `zod` | request, LLM-output and settings validation |
| `archiver` | suite.zip |
| `vitest` (dev) | unit tests |
| ~~OWASP ZAP~~ | **Deferred** (no Docker now). `injection` uses built-in checks; ZAP integration goes to *Later*. |

**LLM:** Anthropic is the default provider (`@anthropic-ai/sdk`, already a dependency;
`ANTHROPIC_API_KEY`). OpenRouter stays an optional fallback through `OPENROUTER_API_KEY`, as in
v1. The `feature/free-openrouter-default` branch won't be merged. The model ID lives in one
config constant with an env override (`ANTHROPIC_MODEL`).

---

## 13. Build phases

This follows the recommended order: cheap tests first (smoke, links, form validation), then flows, a11y and security. Each phase ends in a working app you can demo.

**How phases are built (Phases 2–3):** a team of five roles (two full-stack
developers, a frontend developer, a UI expert, a QA engineer) works in parallel, each in
its own git worktree with clear file ownership. The lead writes the shared contracts and a
brief first, reviews and merges every branch, and runs the unit, acceptance and end-to-end
suites before pushing. QA writes the acceptance and e2e tests from the contracts while the
features are built.

**From Phase 4 on (MVP level, internal tool):** a smaller team, normally two developers
(backend and frontend), with the lead reviewing, merging and running the suites. There's no
standing UI-expert or QA role; a short, focused review is added only where a feature needs
it (e.g. safety). Testing follows the MVP policy in §14.

**Phase 0: Foundation** ✅
- RunManager, EventLog (ndjson + replay), `run.json`, action registry + DAG, per-run dirs, files route.
- **Safety framework:** tiers, attestation, per-run opt-ins (form submissions, intrusive) with hostname confirmation, dangerous-action guard, mutating-request guard, redaction. This ships *before* any interactive action.
- Headless by default + Watch mode. Delete the stale `src/PLAN.md`.

**Phase 1: Mapping** ✅
- `discover`: robots.txt + sitemap.xml + rendered BFS, URL templating, found-via.
- `extract`: full field metadata, forms with action/method, global elements.
- Map outputs: JSON/Mermaid/DOT. Graph view (pages + link edges for now).
- New run page, run dashboard, history. CLI `npm run map`.
- ✅ *Exit:* URL in → live map → JSON/Mermaid/DOT out.

**Phase 2: Starter tests** ✅
- Findings model + table, step format + interpreter + compiler (port v1 `testGenerator.ts`).
- `smoke`, `links`, `form-validation`, `headers`.
- Port `ai-plan` + `review` + `export-suite` + `run-suite` from v1.
- Settings page (host labels, extra denylist/allowlist terms), moved here from Phase 1.
- Design tokens, dark theme, accessibility pass on all pages.
- ✅ *Exit:* "Starter tests" preset runs end to end, and the exported suite passes in plain Playwright. **Met** (acceptance + e2e suites).

**Phase 3: Report** ✅
- ReportBuilder, in-app report, HTML/PDF/JSON/CSV, client and technical editions (§11).
- Carry-over from Phase 2 (see Status → Next up).
- ✅ *Exit:* every run produces a detailed report, and every later action automatically adds a section.

**Phase 4: Flows, auth & robustness** ✅ (MVP)
- Auth profiles (record/import/scripted), dual-identity crawl, session-expiry handling.
- `flows` explorer (state graph, modals, network capture, dummy data + fixtures) and graph view with flow selection.
- `flow-tests`, `negative-paths`, `fuzz`.
- ✅ *Exit:* signup → login → checkout-style paths are mapped, saved and tested, with dangerous actions visibly skipped.

**Phase 5: Non-functional**
- `a11y` (axe + keyboard pass), `performance` (Lighthouse), `responsive` (3 browsers × 3 sizes), `visual` (baselines + diffs).

**Phase 6: Security**
- `auth-checks`: the logged-out part runs on any host with an auth profile. Two-user IDOR
  needs two accounts (developed on the fixture app + ParaBank, which allows free signups).
- `injection`: built-in light checks + HAR/URL-list export.
- `rate-limits`.
- All three run on any host when you opt in per run (§6). They're developed against the
  fixture app and ParaBank first.

**Phase 7: Maintenance & polish**
- `map-diff` + findings diff + compare view.
- "Regression check after deploy" preset, design pass, performance tuning (parallel browser-free work).

**Later:** OWASP ZAP integration (once Docker or a local ZAP install is available),
scheduled re-crawls after deploys (webhook trigger), and a CI GitHub Action wrapping the
CLI. Multi-user hosting is out of scope (decided: local single-user tool).

---

## 14. Testing strategy

> **MVP testing policy (decided 2026-12-02):** Site Explorer is an internal tool, so it is
> built and tested at MVP level. From Phase 4 on:
> - each feature gets a few focused unit tests plus one smoke test of its main flow on the fixture site;
> - no exhaustive matrices (axe across every edition, theme and width; every edge case);
> - one quick run of the existing suites before each merge to `main`;
> - **safety stays strictly tested:** dangerous actions are never triggered, there are no
>   mutations on production hosts, and secrets never appear in outputs.
>
> The suites built in Phases 2–3 stay and keep running; they just don't grow at the same
> rate. The plan below is the original, fuller strategy, kept for reference.

- **Fixture app** (`tests/fixtures/app/`): a small Express app with *known* ground truth:
  - sitemap.xml/robots.txt (including a sitemap-only page)
  - a JS-rendered page that is invisible to a plain fetch
  - forms with required, pattern and length rules, plus one with **missing** server-side validation
  - a modal, XHR calls, and a signup → login → checkout flow
  - a **"Delete account" button** that must be skipped and that fails the test if it's ever hit
  - a broken link, a redirect chain, a console error, a 404 image
  - an a11y contrast error, a slow page, a layout break at phone width
  - a missing CSP and an insecure cookie
  - a protected page reachable logged-out (auth bug), an IDOR endpoint
  - a reflected-XSS field, and no rate limit on login

  Every action is asserted against this ground truth, so tests never depend on live sites.
- **Unit (vitest):**
  - DAG resolution, safety gate decisions, denylist matching, request redaction
  - URL templating, dummy-data generation, step compiler output (snapshot)
  - event replay, finding-ID stability, map-diff, report aggregation, CSV escaping
- **Integration:** each action runs headless against the fixture app, and its `result.json` is checked.
- **E2E (Playwright driving our own app):**
  1. start "Starter tests" + "Functional + flows" on the fixture
  2. refresh mid-run (it must resume)
  3. approve the review gate
  4. check that the Delete button was never clicked
  5. open the report and download the PDF and suite.zip
  6. run the exported suite
- **Real-world smoke:** with no staging environment, 🟡/🔴 behaviour is verified only
  against the fixture app and **ParaBank** (a public demo bank built for testing; you
  already have a `paraBank` repo). Real production sites, including the v1 reference sites,
  get 🟢 passive actions and 🟡 read-only mode (§6.1) during development. Each phase is
  closed only after a run against a production site *without* opt-ins shows that **zero**
  mutating requests went out. E2E tests also check that 🔴 actions are refused without the
  opt-in and hostname confirmation, and run with them.

---

## 15. Risks & mitigations

| Risk | Mitigation |
|---|---|
| State explosion in `flows` | URL templating, global-element dedupe, caps (states, actions per state, depth, time budget), "skipped-limit" edges shown in the map |
| Destructive side effects | Safety framework in phase 0; safe mode aborts unapproved mutating requests; staging recommendation; fixture test that fails if Delete is clicked |
| Session expires mid-run | Expiry detection, scripted re-login or pause for input |
| Long runs vs a dev-server restart | Disk-backed events/state, `interrupted` → Resume |
| Flaky live sites (carousels, A/B tests) | Visual masks and thresholds, retries for network-flaky checks only, caveats in the report |
| Lighthouse/ZAP are heavy | Page caps, opt-in, ZAP optional with built-in fallback |
| Legal/ToS exposure | Attestation, explicit per-run opt-in + hostname confirmation for 🔴, politeness defaults, robots option |

---

## 16. Decisions

| # | Question | Decision | Effect on the plan |
|---|---|---|---|
| 1 | Report audience | **Both** | Client and technical editions from one `report.json` (§11) |
| 2 | Deployment | **Local, single user** | In-process RunManager, JSON on disk, no app login, no DB or queue |
| 3 | Staging environment | **None** | Production-safe *defaults*: 🟡 read-only, 🔴 off; full behaviour verified on the fixture app + ParaBank (§6.1, §14) |
| 6 | Intrusive tests | **Allowed when you ask** | Per-run opt-in + hostname confirmation on any host, production included. Harmless payloads, caps, the guard and a Stop button stay on, and the report records it (§6, §6.1). Form submissions on production work the same way. |
| 4 | Docker / ZAP | **Not available now** | `injection` uses built-in light checks + HAR export; ZAP moved to *Later* (§2.5, §12) |
| 5 | LLM provider | **Anthropic** | Anthropic default, OpenRouter optional fallback; the free-OpenRouter branch isn't merged (§12) |

**Still open (not blocking Phase 0–3):**
- **Test accounts** on your real sites: needed only for logged-in mapping there (Phase 4).
  ParaBank signups cover development.
- **First real target site** for passive runs: the v1 reference sites are used by default.

---

## 17. Progress

### Phase 0: Foundation ✅
| Item | Where | Notes |
|---|---|---|
| Run engine | `src/lib/runs/runManager.ts`, `index.ts` | zod-validated requests, safety gate, DAG resolve, FIFO queue (1 active run), sequential execution, dependency-failure skips, cancel (active, queued, at a gate), gate input, resume, restart recovery (`interrupted`), `globalThis` singleton |
| Event log | `src/lib/runs/eventLog.ts` | `events.ndjson`, persisted before broadcast, `readSince(seq)` replay, subscribers, redaction on write, torn-line recovery |
| Run storage | `src/lib/runs/runStore.ts`, `paths.ts` | atomic `run.json`, run-id validation, `resolveInside` path check, `SE_DATA_DIR` override |
| Actions | `src/lib/actions/types.ts`, `registry.ts` | `ActionDefinition`, `PageCollector`, `ActionContext`, `Finding` (stable ids), summaries; resolver auto-adds prerequisites and rejects unknown ids and cycles; failing collectors are isolated |
| Safety | `src/lib/safety/` | `gate.ts` (attestation, production read-only, per-run opt-ins + hostname confirmation), `guard.ts` (dangerous-action denylist, allowlist, per-element overrides), `requestGuard.ts` (mutating-request guard, service workers blocked), `redact.ts`, `settings.ts` (host labels, extra terms) |
| Crawler hooks | `src/lib/crawler.ts` | headless by default, `collectors`, `signal` (cancel between pages), `delayMs` |
| Per-run folders | `generate-tests`, `run-tests`, `playwright.config.ts` | specs, JSON report and failure artifacts under `data/runs/<runId>/`; config driven by `SE_TEST_DIR`, `SE_RESULTS_FILE`, `SE_OUTPUT_DIR`, `SE_HEADED` |
| Files route | `src/app/api/runs/[runId]/files/[...path]` | replaces `/api/screenshot`; symlink-safe; sandbox CSP + nosniff |
| v1 UI | `src/app/page.tsx` | **Watch browser** toggle; screenshots through the files route |
| Tests | `tests/unit/` (`npm run test:unit`) | 40 tests, including real-browser checks of the request guard and crawler hooks |

**Verified end to end** on the production build against a local site: explore (headless),
screenshots through the files route, path-traversal attempts refused, and generate + run
tests with all output in the run folder.

**Notes from Phase 0:**
- **Fixed a v1 bug.** The `Desktop Chrome` device preset's 1280×720 viewport silently
  overrode the configured 1280×900, so visual tests could never match baselines on short
  pages. The viewport is now re-applied after the preset.
- **The request guard is deliberately not applied to the passive crawl.** Normal page
  loads send background POSTs (GraphQL reads, analytics), as any visitor's browser does.
  The guard wraps interactive actions from Phase 4 on. It can also abort same-origin POSTs
  that are really reads (e.g. GraphQL queries) during interactive actions; Phase 4 will
  add a per-site allowlist for read-only endpoints if real sites need it.
- **Small tightening from the plan:** the form-submissions opt-in also needs the hostname
  typed, the same as intrusive tests (§6.1 updated).
- **The crawler spends about 5 s per page,** mostly in cookie-banner detection timeouts.
  That makes the crawler test slow (~25 s). Worth tuning in Phase 1.

### Phase 1: Mapping ✅
| Item | Where | Notes |
|---|---|---|
| `discover` action | `src/lib/actions/builtin/discover.ts`, `src/lib/discovery/` | robots.txt (groups, wildcards, `$`, longest match), sitemap.xml + indexes + gzip (capped), rendered BFS crawl ordered by depth, URL templates with a per-template sample cap, found-via (seed / sitemap / link), discovered-from, unique page ids, list of URLs not crawled with the reason, robots respected by default (the start URL is always crawled); fails if the start page can't load |
| `extract` action | `src/lib/actions/builtin/extract.ts`, `src/lib/extract/` | page collector: forms (action, method, enctype, submit, hidden-field count), fields (label, name, id, type, required, disabled, visible, pattern/min/max/length/step/autocomplete/options), inputs outside forms, links and buttons incl. `[role=button]`, repeated nav/footer elements marked global; values never read |
| Site graph + exports | `src/lib/map/` | one model used on server and client; link edges marked tree (first discovery) or global (navigation); `graph.json`, `map.mmd` (sections, readable, truncated), `map.dot` (complete) |
| Runs API | `src/app/api/actions`, `src/app/api/runs/**` | catalog; create (400 with every validation and safety error) / list; state; delete; cancel; resume; action results; gate input; graph `?format=json\|mermaid\|dot`; SSE events with replay (`?since` / `Last-Event-ID`), heartbeat and `end` |
| UI | `src/app/page.tsx`, `src/app/runs/**`, `src/components/` | New run (picker with prerequisites locked, presets, per-action options, crawl settings, safety panel with opt-ins + hostname confirmation; later-phase actions greyed out; Re-run prefills but never copies opt-ins); dashboard (live timeline, progress, cancel/resume/re-run/delete; Overview, Map with Cytoscape graph and node details, Pages, Forms, Log, Exports); history; v1 flow moved to `/classic` |
| CLI | `scripts/map.ts` (`npm run map`) | same engine; `--i-have-permission` required; live progress; exit codes 0 / 1 / 2; doesn't mark the web server's active run as interrupted |
| Tests | `tests/unit/`, `tests/fixtures/site.ts` | 59 tests; the fixture site covers robots, a gzipped sitemap index, a sitemap-only page, a JS-rendered link, a robots-disallowed page, templated product pages, a full form and a search box outside any form |

**Verified end to end** on the production build in a headless browser: start a run from
the form, reload mid-crawl (state replays), both actions complete, every tab renders, a map
node opens its details, the runs page, the page at phone width with no horizontal scroll, and
no browser console errors. Via the API: validation errors, SSE replay from a sequence
number, cancel, delete and the three export formats.

**Notes from Phase 1:**
- **Faster crawling.** Cookie-banner detection now waits the full 3 s only on the first
  page and about 0.5 s afterwards (consent lives in the browser context), down from about
  5 s on every page of sites without a banner. Generated tests keep the full wait.
- **Fixed a CLI-only crash.** Under `tsx`, esbuild's keep-names option inserts `__name()`
  calls into functions sent to the page, which threw in the browser. Every crawl context
  now gets a no-op shim (`src/lib/browserContext.ts`), guarded by a CLI test.
- **Page ids are now unique.** v1 gave `/about` and `/about?x=1` the same id, so one
  screenshot overwrote the other.
- **Pages found only via the sitemap** show as separate roots on the map, which makes
  orphan pages easy to spot.
- **Not done in Phase 1:** a Settings page (host labels, extra denylist terms) — host
  labels are only needed once interactive actions exist, so it moves to Phase 2 with
  form validation.


### Phase 2: Starter tests ✅

Built by the five-role team (brief: `docs/phase2/BRIEF.md`). Contracts written first by
the lead: `src/lib/steps/types.ts` (step format), `src/lib/actions/results.ts` (result data
per action), soft ordering (`runsAfter`), availability (`isAvailable`), the `/qa/` fixture
section with ground truth, and the UI class-name contract.

| Area | Where | What |
|---|---|---|
| Step engine | `src/lib/steps/`, `src/lib/suite/` | One step runtime shared by the in-app interpreter, `smoke` and the exported suite (embedded verbatim as `suite/runtime.ts`; a test fails if the copy is stale). Interpreter with screenshots on failure, guard-aware `submit`, abort. Compiler writes a self-contained Playwright project (config, fixtures with the request guard, specs tagged `@<id>`, manifest, baselines, `suite.zip`). |
| `smoke` | page collector | Main-document status, console and uncaught errors, failed/>=400 resources, mixed content; grouped findings; tests and records from what the crawl observed. |
| `links` | site action | Crawl statuses reused; others checked with manual redirect following (full chain), HEAD→GET fallback, concurrency 5, 1 per external host, cache; external links opt-in; bot-blocking 401/403/429/999 reported as "check manually", not broken. |
| `headers` | page collector | CSP (missing/weak), HSTS (https), frame protection, nosniff, referrer and permissions policy, cookie flags (names only); one finding per rule across pages. |
| `form-validation` | site action, interactive | Cases from field constraints (empty, required blank, format, length, range, optional valid submit). Guarded context; dangerous forms skipped before anything is touched; invalid submits never allowed through even in full mode; outcomes from native validity, `aria-invalid`/alerts, blocked requests, navigation; step-format tests + records. |
| `ai-plan`, `review` | site action, gate | v1 analyzer ported with an injectable provider (Anthropic default `claude-sonnet-5-5`, `ANTHROPIC_MODEL` override, OpenRouter fallback); unavailable without a key; review validates the edited plan and writes `test-plan.json`. `/classic` still works. |
| `export-suite`, `run-suite` | site actions | Collects every action's tests plus approved AI cases (v1 heuristics ported, dangerous clicks skipped, crawl screenshots as visual baselines); run-suite executes the export with plain Playwright and maps results back by id. |
| Settings API | `/api/settings` | GET/PUT with validation errors as 400 `{ error, errors[] }`. |
| UI | `src/components/results/`, `src/app/settings/`, dashboard, New run | Findings table (filters, grouping, evidence), Tests view, Smoke/Links/Headers/Form-validation/Suite views, review gate editor with sticky approve bar, dynamic tabs, presets (Starter tests, Test generation, Map only, Everything passive), unavailable actions greyed with reasons, Settings page, dev preview with sample data. |
| Design system | `src/app/globals.css`, `docs/ui/` | Tokens for every colour/space/radius, dark theme, contract styles (severity shown by text, shape and colour), focus rings, reduced motion, 390–1400px layouts; skip link, landmarks, Settings nav link; guidelines, specimen page, axe audit scripts. |
| QA | `tests/acceptance/`, `tests/e2e/`, `docs/qa/` | Test plan with ground truth and a safety matrix; acceptance suite per action and for the safety gate, review gate, suite parity, Starter preset and Settings API; e2e flows incl. reload mid-run, cancel, Settings, axe on every page and results tab. |
| Lead | crawler, registry, merges | Crawler skips dangerous links; registry soft ordering and availability; branch reviews and merges; post-merge fixes below. |

**Verification after merging all five branches:** type check and build clean; 130 unit
tests; acceptance 89 passed + 1 skipped (intrusive, none registered); e2e 13/13 including axe.

**Found during the merge and fixed:**
- **Crawler followed "Sign out"** (`GET /qa/logout`) during the passive crawl → links
  matching the dangerous-action list are now skipped (reason `dangerous`) and reported.
- **Password-leak alarm was a false positive:** the 7-character too-short password filler
  `aaaaaaa` occurred inside another field's too-long value. Length fillers are now a short
  per-field code, so leak checks stay strict and meaningful.
- **QA's e2e assumptions vs the built UI** (tab "Link checks"; Settings adds editable rows):
  tests aligned with the built markup.
- **Accessibility:** faded case notes failed contrast; wide tables weren't keyboard-scrollable.
  Both fixed.
- **Worktrees were created from the old v1 commit;** all five were moved to the Phase 2
  base before any work was committed.

**Decisions made by the team (accepted):** invalid test submissions are always blocked;
external links refusing automated checks are "check manually"; exported tests type a fixed
dummy password (never user data); `/classic` now prefers Anthropic when both keys are set;
ai-plan fails only if every page fails.

**Follow-ups (merged):**
- **Frontend:** UI review items R1–R10 — map colours from theme tokens with a keyboard page
  picker, complete ARIA tabs (arrow/Home/End), named focusable scroll regions, loading /
  empty / error states, one polite status line for action and run changes, new-tab hints,
  inline errors instead of `alert()`; result styles use tokens only. axe: 0 violations of
  any level on every dashboard tab, Settings and New run, light and dark, 1400px and 390px.
- **QA:** per-test and global e2e safety teardown (settings reset before each test; any
  mutation or dangerous hit fails the test and the run unless a test opts into full mode);
  gap tests for the exported suite on a production host (every mutation path aborted), the
  review gate across reload and server restart, and a Settings host label changing a run's
  mode through the UI; `docs/qa/BASELINE.md` and `TEST-PLAN.md` updated.

**Final verification (2026-12-01):** type check and build clean; unit 130; acceptance 93
passed + 1 skipped; e2e 14/14 with the safety teardown; axe clean everywhere.

### Phase 3: Report ✅

Built by the five-role team (brief: `docs/phase3/BRIEF.md`); wrapped up at MVP level after
your decision on 2026-12-02.

| Area | What |
|---|---|
| Model (dev A) | `buildReport`: summary (scores per category with the formula stated, findings by severity, test totals, top 10 issues ranked by severity then pages, narrative from a template or AI-written when a key is set), one section per action with grouped findings and tables, site map, per-page appendix, methodology and limits, production notice. Rule catalog: plain-language text for all 22 rule ids. |
| Rendering + API (dev B) | Self-contained HTML (CSS and downscaled images inlined, no external requests), A4 PDF with header/footer, CSV (findings, tests; formula-safe), site-map image; `GET/POST /api/runs/<id>/report`, `GET/PUT …/report/branding` (PNG/JPEG logos ≤ 200 kB); caching. Header grades; `links` uses `finalUrl`. |
| Template + theme (UI expert) | `ReportDocument` for both editions: cover with branding, summary with score dials and severity bar, action plan, site map, sections, appendix (technical only), methodology. The client edition omits rule ids, locators, requests and stack traces from the markup. Print layout for A4. System / light / dark theme toggle with no flash. |
| Report page (frontend) | `/runs/<id>/report`: edition switch, downloads, regenerate, branding form; dashboard Report button; rule-catalog titles in findings; header grades in the headers view. |
| Tests (QA) | Report acceptance (model vs action results, both editions, PDF, CSV, secrets, branding, API errors, cancelled and resumed runs) and e2e (report page, downloads, theme toggle). |
| Lead | Contracts, after-run report hook, events stream waits for `report_ready`, decisions below, merges. |

**Lead decisions:** top issues by severity first; test totals exclude run-suite; logos
measured in decoded bytes; branding GET returns `{}` when none is saved; AI summary on when a
key is set (`SE_REPORT_AI=off` disables it; only counts and plain wording are sent).

**Checked by hand:** a real Starter run on the fixture produced every format (client PDF 19
pages, technical 30); the client edition contains no rule ids, locators or secrets.

**Not done (MVP):** QA's full axe matrix for the report page (both editions × themes ×
widths) was dropped unrun; the template specimen and the frontend's report-page checks were
axe-clean.

### Phase 4: Flows, logins and input robustness ✅ (MVP)

Two developers + lead (brief: `docs/phase4/BRIEF.md`).

| Area | What |
|---|---|
| Login sessions (backend) | `src/lib/auth/`: import a storageState or cookies, or record by logging in in a visible browser (saved when the window closes); stored owner-only under `data/auth/` (gitignored); applied to every browser context of a run (crawl, form validation, links, flows, fuzz…); API never returns cookie values. |
| Flow explorer (backend) | `flows`: clicks buttons, tabs and unexplored links from each page; detects page changes, dialogs and UI states; records XHR/fetch calls (redacted, blocked ones marked); every click checked against the dangerous-action list; RequestGuard in the run's mode; forms only submitted in full mode. Merged into `graph.json`, Mermaid and DOT. |
| Tests from flows (backend) | `flow-tests` (shortest click paths to every dialog/state plus saved flows, run with the step interpreter, exported with the suite), `negative-paths` (back, reload, double click → duplicate requests, expired session), `fuzz` (long text, emoji, RTL/zero-width, HTML marker, quotes; flags unescaped output, 5xx, JS errors, overflow). Rule catalog and report texts for all new findings. |
| UI (frontend) | Settings → Login sessions; "Log in with" on New run; presets "Functional + flows" and "Everything"; map with click/submit edges, dialog and state shapes, dangerous skips in red, edge details, "Save path as flow"; result tabs for the four actions. |

**Real check on the fixture's logged-in app:** the help dialog and the Activity tab state were
found; "Sign out" and "Place order" were skipped; the cart POST was blocked and nothing that
changes data was sent; the double-clicked "Add to cart" was flagged; the unescaped echo form
was flagged and the escaped search form wasn't; the session cookie appears nowhere in the run
folder or report; no browser errors.

**Two older tests updated** (export-suite ordering now includes the new test actions; Settings
now has two form blocks).

### Phase 5: Non-functional ✅ (MVP)

Built inline from `docs/superpowers/plans/2026-12-02-phase5-non-functional.md` (one developer, TDD per task, one review of the whole branch at the end).

| Area | What |
|---|---|
| Accessibility | `a11y` page collector: axe-core with WCAG 2.1 A/AA tags (AAA optional) on every crawled page, plus a keyboard pass (Tab through the page; flags controls never reached, focus with no visible indicator, and focus that stays on one element). Findings per rule across pages (`a11y:<axe rule>`, `a11y:keyboard-unreachable`, `a11y:focus-not-visible`, `a11y:focus-trap`). |
| Performance | `performance` page collector: Navigation/Resource Timing plus LCP and CLS from PerformanceObserver; graded good / needs work / poor with the Core Web Vitals thresholds (LCP 2.5/4 s, CLS 0.1/0.25, TTFB 0.8/1.8 s, weight 2/5 MB, requests 80/150). |
| Responsive | `responsive` site action: up to N pages at 390×844, 768×1024 and 1366×768 in every installed browser; horizontal overflow (with the widest elements), browser-only script errors, load failures, and a screenshot per cell. |
| Visual | `visual` page collector: masked full-page screenshot per page, compared with the same page in the baseline run via pixelmatch (threshold and max-diff options); different heights are compared on the shared area and flagged as size changes; the first run creates the baseline. |
| UI | Tabs for the four actions (tables, screenshot grid, baseline/current/diff), a "Non-functional" preset, the four entries removed from the "planned" list. |
| Fixture | `/qa/nf/` (not linked from `/qa/`): accessibility problems, a clean control page, a slow and heavy page, a too-wide page, and a page whose colour can be switched between runs (`setVisualVariant`). |

**Bug found by the manual check in the app:** axe failed on every page inside the Next.js
server ("exports is not defined") because webpack had bundled the axe source that gets injected
into pages; unit and acceptance tests run without the bundler and passed. `axe-core` and
`@axe-core/playwright` are now webpack externals, and the e2e test checks the a11y results.

**One older test updated** (the rule catalog's "unknown id" example was `a11y:color-contrast`,
which is now a known rule).

### Phase 6: Security ✅ (MVP)

Two developers + lead (brief: `docs/phase6/BRIEF.md`). Auth checks were split in two so the
existing safety gate applies cleanly.

| Action | Risk | What it does |
|---|---|---|
| `auth-checks` | passive | Pages from the crawl and API calls from flows/page loads, requested again without the login session (GET, no redirects followed); a short anonymous crawl decides what's public. |
| `idor` | intrusive | User A's object URLs (numeric/uuid ids) replayed as A, then with session B; a match is double-checked logged out so public pages aren't reported. GET only; fails clearly without a second session. |
| `injection` | intrusive | Inert `<b data-qa-inj>` marker and a trailing quote in URL parameters and GET form fields (POST forms only in full mode); detects unescaped reflection (also after page scripts run), SQL error messages, 5xx. |
| `rate-limits` | intrusive | Exactly N POSTs per login form (plus forms you pick) with a made-up user and wrong password, no session; throttled = 429, Retry-After, or new captcha/lockout wording. |

**UI:** New run lists exactly what each selected intrusive action will send (from its
options) above the opt-in and hostname confirmation; second login session for IDOR; preset
"Security (permission required)"; result views for the four actions.

**Smoke run on the fixture** (opt-in + hostname, sessions A and B): reports page exposed and
the user API protected; orders leak and invoices are isolated; only the echo form is flagged;
the product page gives a SQL error; `/qa/sec/login` throttles from attempt 6 with exactly 10
POSTs and `/qa/app/login` is flagged as not throttled; no dangerous hits; the only
data-changing requests are the rate-limit attempts; no session value anywhere in the run
folders or reports; intrusive runs without the opt-in or with the wrong hostname are refused.

**Found and fixed:** a fixture routing clash (`/qa/sec` vs `/qa/secure-headers`); rate-limit
detection mistaking page wording for a lockout; the report rule test now covers every
action's rule ids.


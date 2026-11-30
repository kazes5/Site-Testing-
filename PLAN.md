# Site Explorer & Test Plan Generator — Plan

> v1 plan, kept for reference. v2 (selectable actions, live progress, reports, headless by
> default with an optional Watch mode, per-run folders) is in `PLAN_V2.md`.

## Goal
A local desktop-style web app where a user submits a URL, watches a **visible**
(non-headless) browser explore the site page by page, gets an editable
**test plan** (components + functionality), and can generate + run real
**Playwright** tests (functional and visual) from that plan.

## Guiding principle
Keep the pipeline linear and inspectable. Every stage writes plain JSON to
disk. No stage's output is a black box the next stage has to trust blindly —
the user can open `data/runs/<runId>/*.json` at any point.

---

## Architecture

```
┌─────────────┐   SSE    ┌──────────────┐         ┌───────────────┐
│  Next.js UI │◄─────────┤ /api/explore │◄───────►│ Playwright     │
│ (URL form,  │          │ (crawler)    │         │ (headless:false)│
│ live map,   │          └──────────────┘         └───────────────┘
│ plan table, │
│ results)    │   POST   ┌──────────────┐         ┌───────────────┐
│             │─────────►│ /api/analyze │────────►│ Claude API     │
│             │          │              │◄────────┤ (vision+text)  │
│             │          └──────────────┘         └───────────────┘
│             │   POST   ┌────────────────────┐
│             │─────────►│/api/generate-tests │──► writes .spec.ts files
│             │          └────────────────────┘
│             │   POST   ┌────────────────┐
│             │─────────►│/api/run-tests  │──► npx playwright test
└─────────────┘          └────────────────┘
```

Single Next.js app. API routes double as the backend — no separate server.

## Stages

### 1. Explore (crawler)
- `src/lib/crawler.ts`, launched from `POST /api/explore` (SSE stream of progress events)
- Playwright Chromium, **`headless: false`** — the user watches the real browser window
- BFS from seed URL, same-origin only, capped by `maxPages` / `maxDepth` (user-set in UI)
- Per page capture:
  - full-page screenshot → `data/runs/<runId>/screenshots/<pageId>.png`
  - page title, final URL, HTTP status
  - all interactive elements (links, buttons, inputs, forms) with **real Playwright locators** (role + accessible name preferred, CSS fallback)
  - outgoing same-origin links (for the queue)
- One browser instance/context reused for the whole crawl, one tab navigated repeatedly
- Emits SSE events (`page_found`, `page_captured`, `done`) so the UI's sitemap fills in live
- Output: `data/runs/<runId>/sitemap.json` (see schema below)

### 2. Analyze (LLM reasoning)
- `POST /api/analyze` reads `sitemap.json`, for each page sends the screenshot (image) + element list (text) to a vision-capable model
- Provider: Anthropic directly by default, or OpenRouter if `OPENROUTER_API_KEY` is set (no code change needed to switch — see `.env.example`)
- Prompt asks the model to: identify UI components on the page (nav, hero, form, card grid, modal trigger, footer, etc.) and propose test cases per component
- Model responds in strict JSON (schema below) — parsed, validated, attached to the page record; a failed/unparseable response is recorded as `PagePlan.error` and shown in the UI rather than silently producing an empty plan
- Output: `data/runs/<runId>/test-plan.json`

### 3. Review (human-in-the-loop)
- UI renders `test-plan.json` as an editable table: Page → Component → Test Case → Steps → Expected Result → Priority, with per-row checkboxes
- User prunes/edits before generation — nothing is generated from unreviewed output
- "Save changes" persists edits back to `test-plan.json`

### 4. Generate Playwright tests
- `POST /api/generate-tests` walks the **approved** rows of `test-plan.json`
- One `.spec.ts` file per page, written to `generated-tests/<pageSlug>.spec.ts`
- Functional test cases → standard Playwright actions/assertions, using the **locators captured during crawl** (not re-guessed)
- Visual test cases → `expect(page).toHaveScreenshot('<pageId>.png')`, with the crawl's screenshot promoted to the Playwright snapshot baseline
- Output: files on disk + shown in a read-only code viewer in the UI

### 5. Run tests
- `POST /api/run-tests` shells out to `npx playwright test --reporter=json`
- Parses JSON reporter output → pass/fail per test, screenshot diffs for visual tests → shown in a results panel

---

## Data schemas

### `sitemap.json`
```ts
type Sitemap = {
  runId: string;
  seedUrl: string;
  crawledAt: string;
  pages: PageRecord[];
};

type PageRecord = {
  id: string;              // slug, e.g. "about-us"
  url: string;
  title: string;
  status: number;
  screenshotPath: string;
  depth: number;
  elements: ElementRecord[];
  links: string[];          // same-origin URLs found on this page
};

type ElementRecord = {
  kind: "link" | "button" | "input" | "form" | "select" | "other";
  text: string | null;       // visible text / accessible name
  locator: string;            // e.g. role=button[name="Sign up"]
  inputType?: string;         // for inputs
};
```

### `test-plan.json`
```ts
type TestPlan = {
  runId: string;
  generatedAt: string;
  pages: {
    pageId: string;
    url: string;
    components: {
      name: string;            // "Navigation bar", "Signup form"
      description: string;
      testCases: TestCase[];
    }[];
  }[];
};

type TestCase = {
  id: string;
  description: string;
  type: "functional" | "visual";
  steps: string[];             // human-readable, maps to locator actions
  expectedResult: string;
  priority: "high" | "medium" | "low";
  included: boolean;           // set by user review step
};
```

---

## Tech stack

| Piece | Choice | Why |
|---|---|---|
| App framework | Next.js (App Router) | UI + API routes in one project |
| Browser automation | Playwright (`headless: false`) | Crawl and test execution share one dependency |
| Live progress | Server-Sent Events | One-directional; simpler than WebSockets for this |
| LLM analysis | Claude API (vision + text), or OpenRouter as a drop-in alternative | Reasons over screenshots, not just raw HTML; OpenRouter avoids being blocked on Anthropic-account-specific billing/workspace issues |
| Storage | JSON files under `data/runs/<runId>/` | No DB needed for v1 |
| Test generation | Template-based `.spec.ts` writer | Deterministic, no LLM involved at codegen time |
| Styling | Plain CSS / CSS modules | No component kit needed for an internal tool |

## v1 scope cuts (explicitly out of scope for now)
- No auth-gated crawling (login flows) — same-origin public pages only
- No cross-origin crawling
- No database — everything is a run folder on disk
- No cloud/headless deployment story — this runs on the user's machine so "visible browser" means something
- One test file per page, not per component

## Build order
1. ✅ Scaffold Next.js app + Playwright dependency
2. ✅ Crawler (`src/lib/crawler.ts`) + `/api/explore` SSE route — tested against real sites headless:false
3. ✅ Minimal UI: URL form + live sitemap list (no styling polish yet)
4. ✅ Analyzer (`src/lib/analyzer.ts`) + `/api/analyze` — Anthropic or OpenRouter call per page
5. ✅ Test plan table UI (editable, checkboxes)
6. ✅ Test generator (`src/lib/testGenerator.ts`) + `/api/generate-tests`
7. ✅ Run-tests route + results panel
8. ⬜ **Next up:** Visual polish pass on the UI (still plain/unstyled — functional but no design pass has happened)

## Progress notes

Steps 1–7 are done and have been hardened against real sites (caesarstone.com,
loreal.com), not just happy-path localhost testing. Several issues that only show up
against real-world sites were found and fixed along the way, beyond the original plan:

- **Cookie/consent banners**: the crawler and every generated test now detect and
  dismiss cookie consent banners (`src/lib/cookieBanner.ts`), preferring a one-click
  "reject/necessary-only" option over "accept all" where a site offers one, falling
  back to accept-all otherwise. Includes recovery if a click accidentally navigates
  the page instead of just closing the banner (some CMPs' secondary buttons open a
  preferences panel rather than dismissing in place).
- **Cross-site redirects**: a seed URL that redirects to a different host (e.g.
  `caesarstone.co.il` → `www.caesarstone.co.il`) no longer stalls the crawl after one
  page — same-origin tracking now follows the resolved URL.
- **Visual baselines**: the crawl's screenshot is now actually promoted as the
  Playwright snapshot baseline (this was described in the original plan for stage 4
  but not implemented until now), with the test runner's viewport aligned to the
  crawler's so there's no spurious size diff.
- **Per-run isolation**: `generate-tests` clears `generated-tests/` before writing, so
  a new run's tests can't get executed alongside a previous, unrelated site's stale
  spec files.
- **Result reporting**: fixed a bug where `run-tests` always returned `results: []`
  regardless of what actually happened, because it didn't account for Playwright's
  JSON reporter nesting specs inside the `describe`-block suite rather than the
  file-level suite.

## Known limitations (not yet addressed)
- LLM-guessed test cases occasionally reference elements that don't actually exist as
  a plain `getByRole` target (e.g. text rendered inside a third-party iframe widget,
  or wording that doesn't exactly match anything on the page) — surfaces as a test
  timeout. Mitigated by the human review step, but not automatically caught.
- Visual regression tests against a **live** site can flake on content that changes
  between crawl-time and test-run-time (rotating hero banners, promotional carousels)
  — inherent to testing against production rather than a fixed staging snapshot.
- No multi-step cookie-preference-panel navigation (e.g. "Manage preferences" →
  toggle off each category → "Confirm choices") — only one-click banner options are
  handled, by design, since panel structure varies too much per CMP to automate
  reliably.

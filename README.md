# Site Explorer

Give it a URL, let a headless browser explore the site (or tick **Watch browser**
to see it), get an editable test plan, generate Playwright tests from it, and run them.

See `PLAN.md` for the v1 architecture and `PLAN_V2.md` for the v2 plan (selectable
actions, live progress, detailed reports) and its progress.

## Setup

```bash
npm install
npm run install-browsers      # installs Playwright's Chromium
cp .env.example .env.local
# put your Anthropic API key in .env.local
```

## Run

```bash
npm run dev
```

Open http://localhost:3000, paste a URL, click **Explore**. The crawl runs headless
by default; tick **Watch browser** first to get a visible Chrome window (as in v1) for
both the crawl and the test run.

## Tests

```bash
npm run test:unit   # vitest: run engine, safety gate, guards, redaction, crawler hooks
npm run typecheck
```

## Flow

1. **Explore** — sets crawl depth/page cap, launches a visible browser, BFS
   crawls same-origin pages, screenshots each one.
2. **Generate test plan** — sends each screenshot + captured elements to
   Claude, which proposes components and test cases per page.
3. **Review** — the plan renders as an editable table; uncheck anything you
   don't want generated.
4. **Generate Playwright tests** — writes `.spec.ts` files to
   `generated-tests/`, using the real locators captured during the crawl.
5. **Run tests** — executes `npx playwright test` and shows pass/fail.

## Notes

- Runs entirely locally — everything for a run lives in `data/runs/<runId>/`:
  `sitemap.json`, `screenshots/`, `test-plan.json`, `generated-tests/`,
  `test-report.json` and `test-results/`. No database, and no folder shared between runs.
- Local settings (`data/settings.json`) and saved login sessions (`data/auth/`) are
  gitignored.
- Same-origin crawling only, no auth-gated flows — see `PLAN.md` for the
  full list of v1 scope cuts.
- Visual test cases use Playwright's `toHaveScreenshot()`; run the suite
  once to generate baselines, then again to compare.

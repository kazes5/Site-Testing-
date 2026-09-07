# Site Explorer

Give it a URL, watch a real (visible) browser explore the site, get an
editable test plan, generate Playwright tests from it, and run them.

See `PLAN.md` for the full architecture and design rationale.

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

Open http://localhost:3000, paste a URL, click **Explore** — a real Chrome
window will open and you'll watch it navigate the site.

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

- Runs entirely locally — data lives in `data/runs/<runId>/` as plain JSON
  plus a `screenshots/` folder. No database.
- Same-origin crawling only, no auth-gated flows — see `PLAN.md` for the
  full list of v1 scope cuts.
- Visual test cases use Playwright's `toHaveScreenshot()`; run the suite
  once to generate baselines, then again to compare.

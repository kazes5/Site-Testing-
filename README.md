# Site Explorer

Enter a URL, choose which actions to run, watch them progress live, and browse the
results: an interactive site map, every page, and every form, field and button. Runs are
stored on disk, survive page reloads, and can be cancelled, resumed, re-run and deleted.

See `PLAN.md` for the plan and its current status (the Status section at the top is kept
up to date). The original v1 plan is in `docs/history/PLAN_V1.md`.

## Setup

```bash
npm install
npm run install-browsers      # installs Playwright's Chromium
cp .env.example .env.local
# put your Anthropic API key in .env.local (only needed for the AI test plan)
```

## Run the app

```bash
npm run dev
```

Open http://localhost:3000:

1. **New run:** enter the URL, pick actions (or a preset), adjust crawl settings, and
   confirm you own the site or have permission to test it.
2. **Run dashboard** (`/runs/<id>`): live progress per action, then tabs for
   **Overview**, **Map** (interactive graph; click a page for details), **Pages** (including
   URLs found but not crawled, and why), **Forms** (every field with label, type, name,
   required flag and constraints), **Log** and **Exports** (JSON, Mermaid, Graphviz).
3. **Runs** (`/runs`): history, with re-run and delete.

Crawls are headless by default; tick **Watch browser** to see the browser window.

Available actions today:
- **Discover pages:** robots.txt and sitemap.xml (including indexes and .gz), then a
  breadth-first crawl in a real browser that renders JavaScript. Samples a few pages per
  URL template (`/product/:id`) and records how each page was found.
- **Extract fields, buttons & actions:** inventory of every input, select, textarea,
  button, link, form and `[role=button]`, plus each form's action and method. Field values
  are never recorded.

The rest of the catalog (smoke, link checks, form validation, flows, accessibility,
performance, security, map diffing and more) arrives in later phases and is shown greyed
out in the picker. The AI test plan → generate → run tests flow from v1 lives at
`/classic` until it moves onto runs in Phase 2.

## Try it yourself (with the built-in test site)

Run these in two terminals from the project folder:

```bash
npm run fixture   # terminal 1: test site on http://127.0.0.1:4400/
npm run dev       # terminal 2: the app on http://localhost:3000
```

Or start both in the background with one command, and stop them again later:

```bash
./start.sh        # app + test site (./start.sh app or ./start.sh fixture for just one)
./stop.sh         # stops them (same app / fixture options)
```

Logs go to `.run/app.log` and `.run/fixture.log`.

**Non-functional checks:** pick the "Non-functional" preset (accessibility, performance,
responsive, visual) and try it on `http://127.0.0.1:4400/qa/nf/`. The visual check compares
each page with the previous run of the same site, so run it twice. Responsive checks use
Chromium; to add Firefox and Safari's engine, run `npx playwright install firefox webkit` once.

1. **Map a site:** New run → URL `http://127.0.0.1:4400/` → preset "Map only" → tick the
   permission box → Start run. Watch the map grow, then check Pages, Forms and Exports.
2. **Starter tests:** URL `http://127.0.0.1:4400/qa/` → preset "Starter tests". The site has
   known broken links, a redirect chain, console errors, missing security headers, an insecure
   cookie and a form without validation; see Findings, Tests and each action's tab. Forms stay
   read-only, so the fixture terminal should print no "data-changing requests" line.
3. **Report:** when a run finishes, click **Report**: switch client/technical, download the
   PDF/HTML/CSV, try Edit branding.
4. **Logged-in flows:** Settings → Login sessions → Import, paste
   `[{"name":"qa_session","value":"demo-session","domain":"127.0.0.1","path":"/"}]`, name it
   `qa-app`. New run → URL `http://127.0.0.1:4400/qa/app/dashboard` → "Log in with: qa-app" →
   preset "Functional + flows" (add Fuzzing). The map shows the help dialog, the Activity tab
   state, and "Sign out" / "Place order" in red as skipped; Fuzzing flags the Echo form.
5. **Full mode:** Settings → Host labels → add `127.0.0.1` = demo, then rerun step 2 or 4. Now
   valid form submits and "Add to cart" can go through, but dangerous buttons are still skipped.
   Remove the label afterwards.
6. **Your own site:** any site you own or may test. Live sites are read-only by default.
   **Watch browser** shows the browser window. To log in, use Settings → Login sessions → Record:
   a browser window opens; log in, then close it.

The AI test plan (preset "Test generation") needs `ANTHROPIC_API_KEY` in `.env.local`.

## Where things are

| Folder | What's in it |
|---|---|
| `PLAN.md` | The plan and current status (start here) |
| `src/app/` | Pages (New run, dashboard, report, Settings) and API routes (`src/app/api/`) |
| `src/components/` | UI pieces: result views, map, report page, settings |
| `src/lib/actions/builtin/` | One file per action (discover, smoke, links, form-validation, flows, fuzz, …) |
| `src/lib/runs/` | Run engine: queue, events, run storage |
| `src/lib/safety/` | Permission gate, dangerous-action list, request blocking, redaction |
| `src/lib/report/` | Report model, template, PDF / HTML / CSV renderers |
| `tests/` | Unit, acceptance and e2e tests; the built-in test site is `tests/fixtures/site.ts` |
| `docs/` | Team briefs, UI guidelines, QA test plan |

## Command line

```bash
npm run map -- https://example.com --i-have-permission --max-pages 30 --format mermaid --out map.mmd
npm run map -- --help
```

CLI runs use the same engine and are stored in `data/runs/` too, so they appear in the web UI.

## Tests

```bash
npm run test:unit   # vitest: engine, safety, discovery, extraction, graph, CLI (uses a local fixture site)
npm run typecheck
```

## Notes

- Runs entirely locally; everything for a run lives in `data/runs/<runId>/`:
  `run.json`, `events.ndjson`, `sitemap.json`, `graph.json`, `map.mmd`, `map.dot`,
  `screenshots/`, `actions/<id>/result.json` (and, for the classic flow, generated tests and
  their results). No database.
- Local settings (`data/settings.json`) and saved login sessions (`data/auth/`) are gitignored.
- Only test sites you own or have permission to test. Live sites are treated as production:
  interactive actions are read-only and intrusive actions are off unless you opt in for a
  run and confirm the hostname (see `PLAN.md` §6).

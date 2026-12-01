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

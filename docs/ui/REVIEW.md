# Accessibility & UX review — Phase 2 (UI expert)

**Scope:** `/`, `/runs`, `/runs/<id>` (Overview, Map, Pages, Forms, Log, Exports), `/classic`, on the
production build (`next build && next start -p 3201`, `SE_DATA_DIR` temp dir) with a completed
discover + extract run against the fixture site (14 pages).

**Method:** `node docs/ui/audit.mjs --run <runId> --tag before|after --shots` —
`@axe-core/playwright` with tags wcag2a/aa, wcag21a/aa, wcag22aa and best-practice, in light and
dark at 1400px; horizontal-overflow check at 390px in both themes; scripted keyboard pass
(Tab order + visible focus ring); screenshots at deviceScaleFactor 1. Plus manual checks: skip
link, `aria-current`, `data-theme` override vs OS preference, reduced motion. Token contrast:
`node docs/ui/contrast-check.mjs` (all text ≥ 4.5:1, UI/focus ≥ 3:1, both themes). Raw results:
`docs/ui/audit-before.json`, `docs/ui/audit-after.json`.

## Results

axe violations (rules) per page, `critical / serious / moderate / minor`:

| Page | Before light | After light | Before dark | After dark | 390px h-scroll, light / dark |
|---|---|---|---|---|---|
| `/` new run | 0 / 1 / 2 / 0 | **0 / 0 / 0 / 0** | 0 / 1 / 2 / 0 | **0 / 0 / 0 / 0** | 0 → 0 / 0 → 0 |
| `/runs` | 0 / 0 / 2 / 1 | **0 / 0 / 0 / 0** | 0 / 0 / 2 / 1 | **0 / 0 / 0 / 0** | 250px → 0 / 250px → 0 |
| run · Overview | 0 / 0 / 2 / 0 | **0 / 0 / 0 / 0** | 0 / 0 / 2 / 0 | **0 / 0 / 0 / 0** | 91px → 0 / 91px → 0 |
| run · Map | 0 / 0 / 2 / 0 | 0 / 0 / 1 / 0 | 0 / 0 / 2 / 0 | 0 / 0 / 1 / 0 | 88px → 0 / 88px → 0 |
| run · Pages | 0 / 1 / 2 / 0 | **0 / 0 / 0 / 0** | 0 / 1 / 2 / 0 | **0 / 0 / 0 / 0** | 121px → 0 / 121px → 0 |
| run · Forms | 0 / 0 / 2 / 0 | **0 / 0 / 0 / 0** | 0 / 0 / 2 / 0 | **0 / 0 / 0 / 0** | 283px → 0 / 283px → 0 |
| run · Log | 0 / 0 / 2 / 0 | **0 / 0 / 0 / 0** | 0 / 0 / 2 / 0 | **0 / 0 / 0 / 0** | 89px → 0 / 89px → 0 |
| run · Exports | 0 / 1 / 2 / 0 | 0 / 1 / 0 / 0 | 0 / 1 / 2 / 0 | 0 / 1 / 0 / 0 | 91px → 0 / 91px → 0 |
| `/classic` | 1 / 0 / 2 / 0 | **0 / 0 / 0 / 0** | 1 / 0 / 2 / 0 | **0 / 0 / 0 / 0** | 0 → 0 / 0 → 0 |
| `docs/ui/specimen.html` | — | 0 / 0 / 0 / 0 (1400 and 390) | | | 0 |

Before → after, by rule (light; dark identical):

- `/`: color-contrast ×54 (planned action cards at `opacity: .55`), landmark-one-main, region ×18 → **none**
- `/runs`: empty-table-header, landmark-one-main, region ×9 → **none**
- run tabs: landmark-one-main, region ×4–7 on every tab; target-size ×2 (Pages: "Found but not crawled" summaries 16px tall) → **none**, except the two below
- run · Map: → landmark-complementary-is-top-level ×1 (moderate) — **R2**
- run · Exports: scrollable-region-focusable ×1 (serious) — **R1** (was there before too)
- `/classic`: label ×2 (critical), landmark-one-main, region ×6 → **none**

Keyboard pass: before, every stop relied on the browser default ring (thin, low contrast on the
paper background). After, every stop on every page shows the 2px `--focus` ring; the first stop
is "Skip to content", which moves focus to `main#main`; the current nav item carries
`aria-current`. **No serious or critical violations remain on pages the UI expert owns**
(`/runs`, `/classic`, layout). The two remaining ones are in `src/components/run/tabs.tsx`.

### Fixed in UI-owned files

| Where | Fix |
|---|---|
| `layout.tsx` | `main#main` landmark (fixes landmark-one-main + region on every page), `nav aria-label="Main"` with a list, skip link, Settings link, `aria-current` (`page`, or `location` on `/runs/<id>`), `viewport` with `colorScheme` + `themeColor` |
| `globals.css` | tokens + dark theme; `.action-card.planned` no longer uses opacity (dashed border, `--ink-dim` text — fixes 54 contrast failures); 24px minimum targets on tabs, chips, link-buttons, nav links, `details summary`; `--line-strong` (≥ 3:1) borders on form controls (were 1.3:1); `:focus-visible` ring; `.tabs`, `.run-controls`, `.masthead`, `.start-bar` wrap; long URLs/errors break; grids use `min(…, 100%)`; 640px fallback makes unwrapped wide tables scroll inside themselves; reduced motion; forced colours |
| `runs/page.tsx` | table in a focusable `.table-scroll` region with a caption and `scope="col"`; named last column; `.state-loading` / `.state-empty` (no runs vs no filter matches, with "Clear the filter") / `.state-error` with Retry (fetch errors were unhandled); "Re-run …"/"Delete run for …" names include host and time; live dot on active runs |
| `classic/page.tsx` (a11y only) | labels tied to inputs; named plan checkboxes and the empty header; `role="status"` on the explore indicator; step buttons expose `aria-pressed`; error text uses `.error-box`/`.bad`/`.test-error` instead of inline `#c0392b` (which fails in dark mode); screenshot `alt` never empty |

## Open issues in files owned by others

Ordered by impact. Each has a concrete fix; the lead can apply or forward to the owner.

### R1 — Mermaid preview not keyboard-scrollable (axe serious: scrollable-region-focusable)
- **File:** `src/components/run/tabs.tsx` (ExportsTab, `<pre className="code-block">`) — frontend dev
- **Problem:** the `pre` scrolls (max-height 420px, wide lines) but can't receive focus, so keyboard users can't scroll it.
- **Fix:** `<pre className="code-block" tabIndex={0} role="region" aria-label="Mermaid source">{mermaid}</pre>`

### R2 — Node details `aside` nested inside another landmark (axe moderate)
- **File:** `src/components/run/tabs.tsx` lines ~74 and ~120 (`<aside className="node-details">`) — frontend dev
- **Problem:** a complementary landmark inside `main` → `section`; also, selecting a node changes the panel silently.
- **Fix:** use `<section className="node-details" aria-label="Page details" aria-live="polite">` for both the details and the "Click a page…" placeholder.

### R3 — Run dashboard tabs are not a complete ARIA tabs widget
- **File:** `src/app/runs/[runId]/page.tsx` (~line 201) — frontend dev
- **Problem:** `role="tab"` buttons have no `aria-controls`/`id`, there is no `role="tabpanel"`, every tab is a Tab stop, and arrow keys do nothing (the pattern screen readers announce implies arrow navigation).
- **Fix:** give each tab `id={"tab-" + t.id}`, `aria-controls="tabpanel"`, `tabIndex={tab === t.id ? 0 : -1}` and an `onKeyDown` that moves focus/selection with ArrowLeft/ArrowRight/Home/End; wrap the tab content in `<div id="tabpanel" role="tabpanel" aria-labelledby={"tab-" + tab} tabIndex={0}>`. (Phase 2 adds per-action tabs — same component.)

### R4 — Graph canvas uses hard-coded colours (dark mode) and is mouse-only
- **File:** `src/components/run/GraphView.tsx` — frontend dev
- **Problem:** node fill `#fff`, label `#1a1d23`, error `#a83b32`/`#f5e8e6`, forms `#eef3fb`, selected `#1a1d23`, edges `#8a8d94`/`#b8b6ae` are literals, so in dark mode the map shows white boxes on a dark canvas and the selected border (`#1a1d23`) disappears against the dark background. Node labels are 9px. Nodes can only be selected by pointer.
- **Fix:**
  1. Read tokens when building the style and rebuild on theme change:
     ```ts
     const v = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
     // node: background-color v("--surface"), color v("--ink"); error: border v("--danger"), bg v("--danger-bg");
     // forms: bg v("--info-bg"); selected: border v("--focus"), width 4; edge: v("--line-strong"); non-tree edge: v("--line")
     const mq = matchMedia("(prefers-color-scheme: dark)");
     mq.addEventListener("change", () => cy.style(buildStyle()).update());
     ```
  2. Section palette: keep the 8 hues but pick per theme (dark: lighten ~30%, e.g. `#6cc495, #9db5f0, #e0a46a, #c3a4f2, #a3b2cf, #6cc3d1, #c4c46a, #f08fbd`) so borders keep ≥ 3:1 on `--surface`.
  3. `font-size: 10` (min) for labels.
  4. Keyboard path: add a `<select aria-label="Show details for page">` (or a list of buttons) beside the canvas in `MapTab` that calls `setSelected`; the Pages tab remains the full text alternative — say so in the canvas `aria-label` ("… — see the Pages tab for a table").

### R5 — Wide tables should use the `.table-scroll` wrapper
- **File:** `src/components/run/tabs.tsx` (PagesTab table, FieldsTable) — frontend dev
- **Problem:** at ≤ 640px these tables rely on the CSS fallback (`display: block` on the table), which keeps the page from scrolling but can drop table semantics in older Safari/VoiceOver.
- **Fix:** wrap each in `<div className="table-scroll" role="region" aria-label="Pages" tabIndex={0}>…</div>` (“Fields of <form>” for FieldsTable) and add `scope="col"` to the `th`s. Same for every Phase 2 table (findings, matrices, settings) — see GUIDELINES §3.

### R6 — Loading and empty states on the dashboard
- **Files:** `src/app/runs/[runId]/page.tsx` (`Loading run…`, error box), `src/components/run/tabs.tsx` (`Waiting for the first page…`, “The map appears here…”, Forms/Log/Exports hints) — frontend dev
- **Problem:** plain `.empty-hint` paragraphs: not announced, and loading looks like empty.
- **Fix:** `<div className="state-loading" role="status">Loading run…</div>`; live.error → `<div className="state-error" role="alert"><h3>Couldn't load this run</h3><p>{live.error}</p></div>`; "Waiting for the first page…" → `.state-loading role="status"`; empty results → `.state-empty` with one heading and one next step.

### R7 — Run progress isn't announced
- **File:** `src/app/runs/[runId]/page.tsx` — frontend dev
- **Problem:** action status changes (running → succeeded/failed) and the run finishing are visual only.
- **Fix:** add one visually-hidden live region that announces transitions, not every progress tick: `<p className="visually-hidden" role="status">{lastTransition}</p>` where `lastTransition` is set when an action's status changes ("Discover pages succeeded: 14 pages mapped").

### R8 — New-run page: disclosure and disabled-button reasons
- **File:** `src/app/page.tsx` — frontend dev
- **Problems / fixes:**
  - "Options" toggles a region but doesn't expose state → `aria-expanded={openOptions === a.id}` and `aria-controls={"opts-" + a.id}` on the button, `id` on `.action-options`.
  - "Start run" is disabled with no explanation → render the missing items next to it (`<span id="start-hint" className="field-hint">Enter a URL · confirm permission</span>`) and `aria-describedby="start-hint"` on the button.
  - Preset chips don't show which preset is active → `aria-pressed={sameSet(selected, p.ids)}` (styled by `.chip[aria-pressed="true"]`).
  - After a failed start, move focus to the `.error-box` (`ref.current?.focus()` with `tabIndex={-1}`) so screen-reader users hear the errors.
  - The first-panel URL field: `type="url"`, `inputMode="url"`, `autoComplete="url"`.

### R9 — External links open a new tab without saying so
- **Files:** `src/app/runs/[runId]/page.tsx` (~157), `src/components/run/tabs.tsx` (~77, ~169) — frontend dev
- **Fix:** append `<span className="visually-hidden"> (opens in a new tab)</span>` inside each `target="_blank"` link.

### R10 — Small items
- `src/components/run/tabs.tsx` LogTab: give the list `role="log"` (polite by default) so new lines are announced while watching a run.
- `src/components/run/tabs.tsx` ExportsTab: "Copied" feedback → wrap the button label change in, or add, `<span role="status">`.
- `src/app/runs/[runId]/page.tsx`: errors from Cancel/Resume/Delete use `alert()`; prefer an inline `.state-error` near `.run-controls` (native `confirm()` for delete is fine).
- `src/app/classic/page.tsx` (UI-owned, not a11y, left alone): `<>` fragments inside `.map()` have no `key` (React warnings in the console) — use `<Fragment key=…>`; dev A may want to fold this into the classic → runs migration.

## Notes for the frontend dev (Phase 2 components)

- Use the contract classes as shown in `docs/ui/GUIDELINES.md` §3; the specimen (`docs/ui/specimen.html`) is the visual reference in both themes.
- `aria-expanded` belongs on the row's disclosure **button**, not the `tr` (axe flags it on a plain table row). The row styles itself via `:has(button[aria-expanded="true"])` or `.open`.
- In `src/components/results/results.css`, use tokens only (`var(--surface)`, `var(--ink-dim)`, `var(--space-3)`…) — dark mode then works without extra rules.
- Put `.review-bar` as the last child of the `.panel` that holds the plan editor; it is sticky to the viewport bottom.
- The Settings nav link exists now (`/settings`); it has `prefetch={false}` because Next keeps the prefetch of a missing route open. Once `src/app/settings/page.tsx` exists the lead can drop that flag (in `src/app/nav-links.tsx`), but it is harmless to keep.

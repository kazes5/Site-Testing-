# Site Explorer UI guidelines

An internal, technical tool: paper background with a 32px grid, monospace accents, 2px radii,
hairline borders, no decoration that doesn't carry information. These guidelines cover the
tokens in `src/app/globals.css`, the Phase 2 class contract (`docs/phase2/BRIEF.md`) and the
accessibility rules every page must meet (WCAG 2.2 AA).

- **Specimen:** `docs/ui/specimen.html` renders every contract class in both themes (open it
  in a browser; it inlines a copy of `globals.css`, regenerate with `node docs/ui/build-specimen.mjs`).
- **Contrast check:** `node docs/ui/contrast-check.mjs` checks every token pair, both themes.
- **Report specimen:** `npx tsx docs/ui/build-report-specimen.tsx` renders the sample report
  (`tests/fixtures/report/sampleReport.ts`) to `docs/ui/report-specimen-{client,technical}.html`
  and `.pdf`, with screenshots and axe results (section 6).
- **Theme toggle check:** `node docs/ui/theme-toggle-check.mjs` against the app on port 3201 (section 7).
- **Audit:** `node docs/ui/audit.mjs --run <runId> --tag after --shots` (axe + 390px overflow +
  keyboard pass + screenshots) against a running app on port 3201.

Component-specific styles go in `src/components/results/results.css`, and should use the
tokens below rather than literal values — then dark mode comes for free.

---

## 1. Tokens

All tokens live on `:root`. The dark theme redefines the colour and shadow tokens under
`@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) }` and again under
`:root[data-theme="dark"]` (force a theme with `<html data-theme="light|dark">`; the theme
toggle in the top bar does this, see section 7). **Never write
a literal colour in a component** — if no token fits, ask the UI expert for one.

### Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| `--paper` | `#f6f6f3` | `#121417` | page background (under the grid), inputs, cards inside panels |
| `--surface` | `#ffffff` | `#1a1d22` | panels, table headers, toolbars |
| `--surface-sunken` | `#efeeea` | `#23272d` | group header rows, hovered / expanded rows, code chips |
| `--surface-muted` | `#fcfcfa` | `#16191d` | large canvases (graph) |
| `--surface-placeholder` | `#eeeeec` | `#2a2e35` | image placeholders |
| `--track` | `#e6e4dd` | `#2c3037` | progress / severity bar track, skeletons |
| `--grid-line` | `#d9d7d0` | `#1e2126` | the paper grid only |
| `--ink` | `#1a1d23` | `#e9e7e1` | primary text, strong borders, primary button fill |
| `--ink-dim` | `#5b5f68` | `#a4a8b1` | secondary text, labels, table heads (≥ 5.5:1 everywhere) |
| `--ink-inverse` | `#ffffff` | `#121417` | text on `--ink` |
| `--link` / `--focus` | `#2c4f8f` | `#8ab4ff` | links, focus ring |
| `--line` | `#d9d7d0` | `#33373f` | decorative dividers (not for control borders) |
| `--line-strong` | `#8a877f` | `#6e737d` | form-control borders, dashed empty states (≥ 3:1) |
| `--ok` / `-bg` / `-border` | green | green | passed, running, completed, "ok" header |
| `--warn` / `-bg` / `-border` | amber | amber | weak header, interactive risk, warnings |
| `--danger` / `-bg` / `-border` | red | red | failed, missing, errors, destructive buttons |
| `--info` / `-bg` / `-border` | blue | blue | neutral emphasis (method badge) |
| `--violet` / `-bg` / `-border` | violet | violet | "visual" test type |
| `--code-bg` / `--code-ink` | near-black / paper | | code blocks, evidence |
| `--sev-<level>-fg/-bg/-border/-fill` | | | severity badges and bar (section 3) |

Legacy aliases kept for Phase 1 markup: `--live` = `--ok`, `--live-bg` = `--ok-bg`, `--mono`, `--sans`.

### Type scale

| Token | Size | Use |
|---|---|---|
| `--text-2xs` | 10px | mono badges only (`.badge`, `.risk`) |
| `--text-xs` | 11px | mono meta (`.mono-dim`), table heads, status chips |
| `--text-sm` | 12px | secondary text, labels, dense tables |
| `--text-base` | 13px | body, controls, tables |
| `--text-md` | 14px | panel titles (`.panel h2`), legends |
| `--text-lg` | 15px | the main URL field |
| `--text-xl` | 22px | page titles, stat values |

Fonts: `--font-sans` for prose and UI, `--font-mono` for URLs, selectors, ids, numbers, status
words. Weights: `--weight-normal` 400, `--weight-semibold` 600, `--weight-bold` 650 (titles),
`--weight-black` 700 (brand). Line heights `--leading-tight|normal|loose` (1.25 / 1.45 / 1.6).

### Spacing, shape, elevation, motion

- **Spacing:** `--space-N` = N × 4px: `--space-1` 4, `-2` 8, `-3` 12, `-4` 16, `-5` 20, `-6` 24,
  `-8` 32, `-10` 40, `-20` 80, with half steps `--space-0_5` 2, `-1_5` 6, `-2_5` 10, `-3_5` 14, `-4_5` 18.
  Panels pad `--space-5`, table cells `--space-2`, gaps between controls `--space-2`–`--space-3`.
- **Shape:** `--radius` 2px everywhere; `--radius-pill` for run-status pills and chips only;
  `--radius-round` for dots. Borders `--border-width` 1px, `--border-width-strong` 2px (masthead
  rule, review bar, current nav item).
- **Elevation:** flat by default (`--shadow-none`). `--shadow-raised` for popovers,
  `--shadow-sticky` for the sticky review bar.
- **Layout:** `--shell-width` 1200px, `--shell-width-wide` 1400px (`.app-shell.wide`),
  `--target-min` 24px (minimum target size, WCAG 2.5.8).
- **Motion:** `--duration-fast` 0.15s, `--duration-base` 0.4s, `--duration-pulse` 1.2s,
  `--duration-spin` 0.9s. Everything collapses under `prefers-reduced-motion: reduce`.

---

## 2. Language

**Severity** (findings): `critical` · `serious` · `moderate` · `minor` · `info`, always lower-case
in badges, always in that order (filters, legends, sort). Meaning, per the brief: critical =
broken for every visitor / security hole; serious = broken page or feature; moderate =
degraded; minor = best practice; info = FYI.

**Test status:** `passed` · `failed` · `skipped`. **Case outcome** (form validation): `pass` ·
`fail` · `skip`. **Header check:** `ok` · `weak` · `missing`.

Write UI text as plain statements: "3 broken links on 2 pages", not "Oops!". Counts with units
("14 pages", "0 findings"). Titles name the problem ("Image returns 404"), recommendations start
with a verb ("Add a `Content-Security-Policy` header…").

---

## 3. Contract classes

Every status-like element pairs **colour + shape/glyph + text**. Never ship a coloured dot or
cell with no words; when space is tight, put the word in `.visually-hidden`.

### Severity badge — `.sev.sev-<level>`

The level is shown by fill weight (critical and serious are solid, moderate and minor tinted,
info dashed outline), a shape glyph drawn by CSS (square, triangle, diamond, dot, ring) and
the word. Write the word inside the badge.

```html
<span class="sev sev-critical">critical</span>
<span class="sev sev-serious">serious</span>
<span class="sev sev-moderate">moderate</span>
<span class="sev sev-minor">minor</span>
<span class="sev sev-info">info</span>
```

### Severity distribution bar — `.sev-bar > span.sev-<level>`

Segments get `style="flex-grow: <count>"`; omit zero-count segments. The bar is a picture of
numbers that must also exist as text: give it `role="img"` and an `aria-label` with the counts,
and render a `.sev-legend` next to it. Segments are separated by a 2px gap, and serious/minor
carry a hatch so neighbours stay distinct without colour vision; the gaps show the panel surface. An empty bar (no findings) is
just the track: `<div class="sev-bar" role="img" aria-label="No findings"></div>`.

```html
<div class="sev-bar" role="img" aria-label="Findings: 1 critical, 3 serious, 5 moderate, 2 minor, 4 info">
  <span class="sev-critical" style="flex-grow:1"></span>
  <span class="sev-serious" style="flex-grow:3"></span>
  <span class="sev-moderate" style="flex-grow:5"></span>
  <span class="sev-minor" style="flex-grow:2"></span>
  <span class="sev-info" style="flex-grow:4"></span>
</div>
<ul class="sev-legend" aria-hidden="true">
  <li><span class="sev sev-critical">critical</span> <strong>1</strong></li>
  <li><span class="sev sev-serious">serious</span> <strong>3</strong></li>
  …
</ul>
```

(`aria-hidden` on the legend avoids reading the counts twice; drop it if the bar has no label.)

### Test status — `.test-status.passed|failed|skipped`

CSS adds the glyph (✓ ✗ –); you write the word.

```html
<span class="test-status passed">passed</span>
<span class="test-status failed">failed</span>
<span class="test-status skipped">skipped</span>
```

### Findings — `.findings`, `.findings-toolbar`, `.findings-table`, `tr.finding-row`, `.finding-detail`, `.finding-evidence`

- Toolbar: native `<select>`/`<input>` each with a visible `<label>`; a live count in `.count`
  (`aria-live="polite"`).
- The table sits in a `.table-scroll` region so it scrolls inside its container at phone width.
- Each row's title is a **`<button aria-expanded aria-controls>`** — the row itself is not
  focusable; clicking anywhere on the row may toggle too, but the button is the keyboard path.
  Only the button carries `aria-expanded` (it is not valid on a plain `<tr>`); the row picks up
  the expanded styling from `tr.finding-row:has(button[aria-expanded="true"])`, or add `.open` to the row.
- The detail is the next row: `<tr class="finding-detail" id="…"><td colspan="N">…</td></tr>`
  (or a `div.finding-detail` outside tables). Headings inside are one level below the section
  heading (`h4` under an `h3` "Findings"); `.detail-label` styles a non-heading label the same way.
- `.recommendation` gets a green rule. Evidence is `pre.finding-evidence` (redacted text,
  scrolls at 320px) or `figure.finding-evidence` with an `img` that has a real `alt`.

```html
<section class="findings" aria-labelledby="f-title">
  <h3 id="f-title" class="sub-head">Findings</h3>
  <div class="findings-toolbar">
    <label>Severity <select><option>All</option><option>critical</option>…</select></label>
    <label>Page <input type="search" placeholder="/path"></label>
    <span class="count" aria-live="polite">12 findings</span>
  </div>
  <div class="table-scroll" role="region" aria-label="Findings table" tabindex="0">
    <table class="findings-table">
      <thead><tr><th scope="col">Severity</th><th scope="col">Finding</th><th scope="col">Page</th><th scope="col" class="num">Count</th></tr></thead>
      <tbody>
        <tr class="finding-row">
          <td><span class="sev sev-serious">serious</span></td>
          <td><button aria-expanded="true" aria-controls="fd-1">Link returns 404</button></td>
          <td class="mono">/qa/broken-links</td>
          <td class="num">1</td>
        </tr>
        <tr class="finding-detail" id="fd-1">
          <td colspan="4">
            <p>The link “Missing page” points to <code>/qa/missing</code>, which returns 404.</p>
            <h4>Recommendation</h4>
            <p class="recommendation">Fix or remove the link.</p>
            <dl><dt>Rule</dt><dd>links:broken</dd><dt>Locator</dt><dd>role=link[name="Missing page"]</dd></dl>
            <h4>Evidence</h4>
            <pre class="finding-evidence">GET /qa/missing → 404</pre>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</section>
```

### Case matrix (form validation) — `table.case-matrix`, `.case.pass|fail|skip`

Rows are fields (`th scope="row"`), columns are case kinds (`th scope="col"`). Put the class on
an inline element in the cell (or on the `td`). CSS adds ✓ ✗ –; write the word, or a
`.visually-hidden` word plus a `title` with the outcome detail.

```html
<div class="table-scroll" role="region" aria-label="Validation cases for #signup" tabindex="0">
  <table class="case-matrix">
    <thead><tr><th scope="col">Field</th><th scope="col">required-blank</th><th scope="col">bad-format</th><th scope="col">too-short</th></tr></thead>
    <tbody>
      <tr><th scope="row">Email</th>
        <td><span class="case pass" title="error shown">pass</span></td>
        <td><span class="case fail" title="no error shown">fail</span></td>
        <td><span class="case skip">skip</span></td></tr>
    </tbody>
  </table>
</div>
```

### Header matrix — `table.header-matrix`, `.hdr.ok|weak|missing`

Rows are pages, columns are headers (or the reverse). CSS adds ✓ ! ✗.

```html
<table class="header-matrix">
  <thead><tr><th scope="col">Page</th><th scope="col">CSP</th><th scope="col">HSTS</th><th scope="col">X-Frame-Options</th></tr></thead>
  <tbody><tr><th scope="row">/qa/</th>
    <td><span class="hdr missing">missing</span></td>
    <td><span class="hdr weak" title="max-age below 6 months">weak</span></td>
    <td><span class="hdr ok">ok</span></td></tr></tbody>
</table>
```

### States — `.state-empty`, `.state-loading`, `.state-error`

Every data view has all three. Say what is (not) there and what to do next.

```html
<div class="state-empty"><h3>No findings</h3><p>Headers checked on 14 pages — nothing to report.</p></div>

<div class="state-loading" role="status">Loading findings…</div>

<div class="state-error" role="alert">
  <h3>Couldn't load results</h3>
  <p>The server returned 500. <button class="link-button">Retry</button></p>
</div>
```

`role="status"` on loading (polite), `role="alert"` on errors that appear after a user action.
The loading spinner stops spinning under reduced motion but stays visible.

### Review gate — `.review-bar`

A sticky bar at the bottom of the panel holding the plan editor. It bleeds to the panel edges
(negative margins equal to the panel padding), so put it as the **last child of a `.panel`**.
Summary on the left, actions on the right; at phone width the buttons go full width.

```html
<div class="review-bar" role="region" aria-label="Review">
  <span class="summary"><strong>18</strong> of 24 tests selected</span>
  <div class="actions">
    <button class="secondary">Cancel run</button>
    <button class="primary">Approve &amp; continue</button>
  </div>
</div>
```

### Settings — `.settings-form`, `.settings-table`

Group with `fieldset` + `legend`; every control has a visible `<label>`. Rows of a
`.settings-table` are editable records; the remove button names the row
(`aria-label="Remove staging.example.com"`). Confirm a save with `.saved` inside `role="status"`.

```html
<form class="settings-form">
  <fieldset>
    <legend>Host labels</legend>
    <div class="table-scroll" role="region" aria-label="Host labels" tabindex="0">
      <table class="settings-table">
        <thead><tr><th scope="col">Host</th><th scope="col">Label</th><th scope="col"><span class="visually-hidden">Actions</span></th></tr></thead>
        <tbody><tr>
          <td><input aria-label="Host" value="staging.example.com"></td>
          <td><select aria-label="Label for staging.example.com"><option>staging</option><option>production</option><option>demo</option></select></td>
          <td class="actions"><button type="button" class="link-button danger" aria-label="Remove staging.example.com">Remove</button></td>
        </tr></tbody>
      </table>
    </div>
    <button type="button" class="secondary">Add host</button>
  </fieldset>
  <fieldset>
    <legend>Extra dangerous-action terms</legend>
    <div class="field"><label for="terms">One term per line</label><textarea id="terms"></textarea></div>
  </fieldset>
  <div class="form-actions"><button class="primary">Save settings</button><span role="status"><span class="saved">Saved</span></span></div>
</form>
```

### Helpers

`.table-scroll` (scroll wrapper; add `role="region"`, an `aria-label` and `tabindex="0"`),
`.visually-hidden`, `.field-hint`, `.field-error` (pair with `aria-invalid` +
`aria-describedby`), `.chip[aria-pressed]` (toggle filters), `button.danger`, `.skeleton`.

---

## 4. Patterns

- **Tables:** `th scope="col"` for heads, `th scope="row"` for row labels; numbers right-aligned
  in mono (`.num`); URLs and selectors in mono and allowed to break (`.break`). Wrap in
  `.table-scroll` — at 640px and below unwrapped contract tables fall back to scrolling
  themselves, but the wrapper is the supported path.
- **Empty states:** dashed box, one heading, one sentence of next step. Never an empty table
  with headers only.
- **Loading:** `.state-loading` for first load; keep stale data visible while refreshing.
  Live-updating counts use `aria-live="polite"`, never on whole tables.
- **Errors:** `.state-error` for a failed view, `.error-box` for form submission errors, inline
  `.field-error` per field.
- **Destructive actions:** `.link-button.danger` or `button.danger`, with a name that says
  what is destroyed ("Delete run for example.com").
- **Tabs:** `role="tablist"` / `role="tab"` with `aria-selected`, `aria-controls` and roving
  `tabindex` (arrow keys move between tabs); the panel is `role="tabpanel"` with `aria-labelledby`.

---

## 5. Accessibility rules (WCAG 2.2 AA)

1. **Contrast:** text ≥ 4.5:1, UI boundaries and focus ≥ 3:1, in both themes — use tokens and
   run `node docs/ui/contrast-check.mjs`. Never dim text with `opacity`; use `--ink-dim`.
2. **Not colour alone:** every status pairs a glyph/shape with a word (section 3).
3. **Focus:** never remove outlines; `:focus-visible` draws a 2px `--focus` ring with 2px offset.
   Custom widgets must be reachable and operable with Tab, Enter/Space and arrows.
4. **Names:** every control has a visible label or `aria-label`; icon-only buttons name the
   object ("Remove staging.example.com"); links say where they go.
5. **Structure:** one `h1` per page (the masthead / run title), headings in order, landmarks
   come from the layout (`header`, `nav`, `main#main`); a skip link is provided.
6. **Targets:** interactive elements are at least 24×24px (`--target-min`) or spaced to match.
7. **Reflow:** no horizontal page scroll from 390px to 1400px; wide content scrolls inside
   `.table-scroll` (which must be focusable so keyboard users can scroll it).
8. **Motion:** honour `prefers-reduced-motion` (handled globally — don't add JS animation that
   ignores it).
9. **Live regions:** `role="status"` for progress and saves, `role="alert"` only for errors.
10. **Images:** screenshots get `alt="Screenshot of <page title>"`; decorative images `alt=""`.

---

## 6. Report (`src/lib/report/template/`)

`ReportDocument` renders a `ReportModel` (`src/lib/report/types.ts`) for one edition. The same
component produces the HTML/PDF exports (`react-dom/server`) and the in-app page at
`/runs/<id>/report`.

### Rules for the component

- **Plain React:** no hooks, no browser APIs, no `Date.now()` and no locale formatting (dates
  are formatted by hand in UTC). The output is deterministic, so it hydrates without
  mismatches. `React` is imported explicitly because tsx and vitest use the classic JSX runtime.
- **No CSS import in the component.** The in-app page imports `template/report.css`; the HTML
  renderer reads the file and inlines it. Images go through the `assetUrl(runRelativePath)` prop
  (data URIs in exports, `/api/runs/<id>/files/<path>` in the app). The client logo is already a
  data URL and is used as it is.
- **Editions:** the client edition **does not render** rule ids, locators, requests, evidence
  snippets (they can hold stack traces), action errors, action options, the run id or the
  per-page appendix. They are left out of the markup, not hidden with CSS.
  `tests/unit/reportTemplate.test.ts` enforces this for both sample models. Visuals with
  `edition` set appear only in that edition. Titles use `plainTitle` (client) or `title`
  (technical). Branding (logo, "prepared for/by", intro) appears only on the client cover.
- **Structure:** one `h1` (the cover title); `h2` for each major section (production notice,
  executive summary, site map, one per action, appendix, methodology); `h3` inside a section;
  `h4` for finding titles and appendix sub-heads. Each section is a `<section aria-labelledby>`.
  The table of contents is a `nav` labelled "Report contents".
- **Tables:** always the `Table` helper: a focusable scroll region named after the table, with a
  `<caption>`, `th scope="col"` heads and a `th scope="row"` first cell. Visual tables get the
  first column as row headers automatically.
- **Never colour alone:** severity uses `.rd-sev.rd-sev-<level>`: the word, a shape glyph
  (square, triangle, diamond, dot, ring) and fill weight. Status words in table cells (`pass`,
  `fail`, `ok`, `missing`, `weak`, `skipped`, `n/a`, `yes`, `no`…) become `.rd-tone` with ✓ ✗ ! –.
  Metric tones add a glyph and visually hidden text. Score dials show the number, a band word
  ("Good" ≥ 90, "Needs work" 50–89, "Poor" < 50, "Not tested" for `null`) with a glyph, and
  "N out of 100" for screen readers. The SVG is `aria-hidden`.
- **AI narrative:** when `narrative.source` is `"ai"`, a visible "AI-written summary (model)"
  label sits above the text in both editions. The technical edition also says when the text is
  template-written.
- **Production notice:** rendered right after the cover in both editions whenever
  `safety.productionNotice` is set, with the confirmed host and the opt-ins used.

### Rules for `report.css`

- Every selector starts with `.report-doc`, except `@page { size: A4 }`, which can't be scoped.
  Classes use the `rd-` prefix, so the app's `.sev` and `.test-status` never apply.
- **Paper palette:** `--rd-*` tokens on `.report-doc`, light only. The report stays light in the
  dark app theme, like a sheet of paper. The app tokens read by global element rules (`--ink`,
  `--link`, `--focus`, `--paper`, `--surface`) are reset to light values inside the report, and
  `color-scheme: light` keeps scrollbars and controls light. Text is ≥ 4.5:1 and dial arcs and
  boundaries are ≥ 3:1 on every report surface.
- **Narrow widths:** `@media screen and (max-width: 720px)` stacks the summary grid, definition
  lists and appendix, and uses 2-column metric tiles and 3-column dials. It is `screen`-only on
  purpose: an A4 page is only about 680 CSS px wide, and print must keep the wide layout.
- **Print (A4):** major sections (`.rd-major`) start on a new page. Cover, production notice
  and contents share page 1. Headings and captions avoid breaking after themselves. Table rows,
  finding cards, issues, dials, metrics, figures and callouts avoid breaking inside, and
  `thead` repeats on every page. Long technical finding cards (more than 6 affected rows,
  `.rd-finding-long`) keep their explanation together but may break between table rows.
  Screenshots are capped at 85 mm (45 mm for evidence thumbnails). Badges, bars and dials use
  `print-color-adjust: exact`. Margins, header and footer come from `page.pdf()`.

### Checking the report

`npx tsx docs/ui/build-report-specimen.tsx` captures real screenshots of the fixture `/qa/`
pages and draws the site map with Cytoscape. It then writes the specimens, screenshots at
1400 and 390 px (`docs/ui/screenshots/report-<edition>-<width>.jpg`), the A4 PDFs, a contact
sheet of every PDF page (`report-<edition>-print.png`, made with `pdftoppm`), and the axe
results (all rules, light and dark OS scheme) in `docs/ui/report-specimen-axe.txt`. It exits
with a non-zero code on any violation or horizontal overflow.

---

## 7. Theme toggle

The top bar ends with a labelled native `<select>` ("Theme": System / Light / Dark), defined in
`src/app/theme-toggle.tsx`:

- **Light/Dark** set `data-theme` on `<html>`. **System** removes it, so the
  `prefers-color-scheme` block in `globals.css` applies.
- The choice is stored in `localStorage["se-theme"]`, and System removes the key. Every storage
  access is in `try/catch`: with storage blocked, the choice lasts for the current page view.
- **No flash:** `THEME_INIT_SCRIPT` is inlined in the layout `<head>` and sets `data-theme`
  before the body is parsed. `<html suppressHydrationWarning>` allows for that. The control
  renders "System" on the server and shows the stored value after mount. The page colours are
  right from the first frame, even with all app JavaScript blocked.
- A `storage` listener keeps other open tabs in sync.
- `node docs/ui/theme-toggle-check.mjs` checks both directions (OS light → Dark, OS dark →
  Light): persistence across reloads on `/`, `/runs` and `/settings`, the first-frame colours,
  blocked JavaScript, blocked storage, axe on the top bar and the 390 px layout. Results are in
  `docs/ui/theme-toggle-check.txt`.
- New theme-dependent CSS needs nothing extra: use the tokens and both themes work.

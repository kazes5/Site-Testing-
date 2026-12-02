# Phase 5: Non-functional checks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the four Phase 5 actions (`a11y`, `performance`, `responsive`, `visual`) at MVP level, each with findings, a dashboard tab, report text, and a "Non-functional" preset.

**Architecture:** `a11y`, `performance` and `visual` are **page collectors** on `discover`: they run on each page while the crawl has it open (one visit, many checks). `responsive` is a **site action**: it reopens up to N mapped pages at three viewport sizes, in every installed browser. Pure logic (grading, grouping, diffing, picking a baseline) lives in `src/lib/checks/*.ts` so it can be unit-tested without a browser. Action files only connect it to Playwright.

**Tech Stack:** TypeScript, Next.js 14, Playwright, `@axe-core/playwright` (already installed), new: `pixelmatch@^5.3.0` + `pngjs@^7.0.0` (+ `@types/pixelmatch`, `@types/pngjs`), Vitest.

**Spec:** `PLAN.md` §2.4 (Non-functional), §2.8 (presets), §3.2 (collectors share the crawl), §4 (action interfaces), Status → "Next up" item 1. Conventions: `docs/phase2/BRIEF.md`, `docs/phase4/BRIEF.md`.

## Global Constraints

- MVP level (PLAN §13–§14): working features, a few focused tests each, one acceptance run on the fixture. All four actions are `risk: "passive"`.
- Every new finding `ruleId` is `"<actionId>:<rule>"` and gets an entry in `src/lib/report/rules.ts` `RULES` (axe rules: entries for the five listed in Task 2; others rely on `ruleInfo()`'s fallback plus the finding's own text).
- Every new action gets a `src/lib/report/model/catalog.ts` entry (`method`, `methodology`), written in the plain-language style of the existing entries.
- No secrets in results, events or reports (cookie values, field values). Every browser context a new action creates uses `authContextOptions(ctx.settings)` and `prepareContext()`.
- A collector's `afterLoad` must never throw: catch, record the page as `error`, carry on (the crawl serves every collector).
- Pixel diff via `pixelmatch` + `pngjs` only; no Lighthouse in this phase (see Decisions).
- Never `npm install` packages other than the four named above.
- Unit tests in `tests/unit/`, acceptance tests in `tests/acceptance/`; run with `npm run test:unit` / `npm run test:acceptance`; `npm run typecheck` must stay clean.

## Decisions (made for MVP; flag to the user)

1. **Lighthouse deferred.** `performance` measures in the page (Navigation Timing, Resource Timing, LCP and CLS via `PerformanceObserver`) for every page. That covers the Core Web Vitals the spec names, without a heavy dependency or a second Chrome. TBT/INP aren't measured.
2. **Firefox / WebKit are optional.** `responsive` always uses Chromium and adds Firefox / WebKit only when they're installed (`npx playwright install firefox webkit`). Otherwise it logs that it skipped them. Neither browser is installed on this machine.
3. **Baseline = the latest earlier run of the same origin whose `visual` succeeded**, unless the option `baselineRunId` names one. There's no "mark as baseline" button in this phase. The first run reports "baseline created".
4. **Deferred:** responsive flow replay, and the "Esc closes modals" keyboard check (both need `flows` data; Phase 7 polish).

## Review Focus

1. A page that errors or times out while a collector is on it → that page is recorded with `error`, the crawl and the other collectors continue, and the action succeeds. (Tests: Task 2 step 1, Task 3 step 1, Task 5 step 1, `collectorSurvivesBrokenPage` in each.)
2. `visual` with no baseline (first run), or with pages added or removed since the baseline → info-level "baseline created" / "new page" / "page missing" entries, never a failure. (Task 5 `compareToBaseline` tests.)
3. `visual` screenshots of different heights (`pixelmatch` throws on unequal sizes) → compare the shared top area and add a `visual:size-changed` finding; no crash. (Task 5 `diffImages` test.)
4. `responsive` when Firefox/WebKit aren't installed, or a page fails in one browser → that browser is skipped with a log line, or that cell becomes `error`, and the action still succeeds. (Task 4 `availableBrowsers` / `cellFromError` tests.)
5. The keyboard pass on a page with no focusable elements, or where focus escapes into an iframe or the address bar → bounded by `maxTabs`, no false `a11y:focus-trap`. (Task 2 `analyzeTabSequence` tests.)

---

### Task 1: Contracts, dependencies and fixture pages

**Files:**
- Modify: `package.json`, `package-lock.json` (via `npm install pixelmatch@^5.3.0 pngjs@^7.0.0 && npm install -D @types/pixelmatch @types/pngjs`)
- Modify: `src/lib/actions/results.ts` (append the Phase 5 section)
- Modify: `tests/fixtures/site.ts` (new `/qa/nf/` section + `setVisualVariant`)
- Test: `tests/unit/fixtureNf.test.ts`

**Interfaces:**
- Produces (in `results.ts`, exact names; later tasks import these):

```ts
// ---------- a11y (page collector on discover) ----------
export interface A11yViolation { rule: string; impact: "critical" | "serious" | "moderate" | "minor"; help: string; helpUrl: string; nodes: number; targets: string[] /* first 5 selectors */ }
export interface KeyboardResult { focusable: number; reached: number; unreachable: string[] /* first 10 selectors */; noVisibleFocus: string[] /* first 10 */; trapped: string | null }
export interface A11yPage { pageId: string; url: string; violations: A11yViolation[]; keyboard: KeyboardResult | null; error?: string }
export interface A11yData { tags: string[]; pages: A11yPage[] }

// ---------- performance (page collector on discover) ----------
export interface PerfMetrics { ttfbMs: number | null; domContentLoadedMs: number | null; loadMs: number | null; lcpMs: number | null; cls: number | null; transferBytes: number; requests: number }
export type PerfGrade = "good" | "needs-improvement" | "poor";
export interface PerfPage { pageId: string; url: string; metrics: PerfMetrics | null; grades: Partial<Record<keyof PerfMetrics, PerfGrade>>; error?: string }
export interface PerformanceData { pages: PerfPage[] }

// ---------- responsive (site action) ----------
export type BrowserName = "chromium" | "firefox" | "webkit";
export interface DeviceSize { name: "phone" | "tablet" | "desktop"; width: number; height: number }
export interface ResponsiveCell { pageId: string; url: string; browser: BrowserName; device: DeviceSize["name"]; overflowPx: number; offenders: string[] /* first 3 selectors */; jsErrors: string[] /* first 5, redacted */; screenshot?: string /* run-relative */; error?: string }
export interface ResponsiveData { browsers: BrowserName[]; skippedBrowsers: { browser: BrowserName; reason: string }[]; devices: DeviceSize[]; cells: ResponsiveCell[] }

// ---------- visual (page collector on discover) ----------
export type VisualStatus = "baseline-created" | "unchanged" | "changed" | "size-changed" | "new-page" | "missing-page" | "error";
export interface VisualPage { key: string /* path+search */; pageId?: string; url: string; status: VisualStatus; diffRatio?: number; current?: string; baseline?: string; diff?: string /* run-relative or /api file paths, see Task 5 */; error?: string }
export interface VisualData { baselineRunId: string | null; threshold: number; maxDiffRatio: number; pages: VisualPage[] }
```

- Fixture ground truth (exported comment block at the top of the section; seed `${site.url}qa/nf/`, **not linked** from `/qa/` so the existing ground-truth counts don't change):
  - `/qa/nf/` index, linking to every page below.
  - `/qa/nf/a11y`: `<img src="/qa/nf/pixel.png">` with no alt; `#aaa` text on `#fff`; `<input name="q">` with no label; `<button></button>` with no name; `<div role="button" onclick="">Fake</div>` with no tabindex (keyboard-unreachable); `<a href="/qa/nf/clean" class="nofocus">` with `.nofocus:focus{outline:none}` (no visible focus).
  - `/qa/nf/clean`: an accessible page with no issues and no overflow (negative control).
  - `/qa/nf/slow`: the server waits 1200 ms before responding; loads `/qa/nf/heavy.js` (2,200,000 bytes of `//` comment, `content-type: text/javascript`).
  - `/qa/nf/wide`: `<div style="width:1000px">` → overflows on phone (390) and tablet (768) but not desktop (1366).
  - `/qa/nf/changing`: a 300×200 block whose colour is `#2a6` for variant `"a"` and `#c33` for `"b"`, plus `<time id="now">` holding `Date.now()` (changes on every load).
  - `/qa/nf/pixel.png`: a valid 1×1 PNG.
  - `FixtureSite.setVisualVariant(v: "a" | "b"): void` (default `"a"`).

- [ ] **Step 1: Write the failing test** `tests/unit/fixtureNf.test.ts`

```ts
it("serves the /qa/nf/ section with its ground truth", async () => {
  const site = await startFixtureSite();
  const get = (p: string) => fetch(site.url + p.replace(/^\//, ""));
  expect((await (await get("/qa/nf/")).text())).toMatch(/qa\/nf\/a11y[\s\S]*qa\/nf\/wide/);
  const t0 = Date.now(); await get("/qa/nf/slow"); expect(Date.now() - t0).toBeGreaterThanOrEqual(1100);
  expect((await (await get("/qa/nf/heavy.js")).arrayBuffer()).byteLength).toBe(2_200_000);
  expect(await (await get("/qa/nf/changing")).text()).toContain("#2a6");
  site.setVisualVariant("b");
  expect(await (await get("/qa/nf/changing")).text()).toContain("#c33");
  expect(await (await get("/qa/")).text()).not.toContain("/qa/nf/");
  await site.close();
});
```

- [ ] **Step 2: Run it to verify it fails:** `npx vitest run tests/unit/fixtureNf.test.ts` → FAIL (404 / `setVisualVariant is not a function`).
- [ ] **Step 3: Install the four packages, add the result types, add the fixture section** (follow the existing `/qa/app` routing style in `site.ts`).
- [ ] **Step 4: Run** `npx vitest run tests/unit/fixtureNf.test.ts && npm run typecheck` → PASS, clean.
- [ ] **Step 5: Run the existing suites to confirm the fixture change broke nothing:** `npm run test:unit` → 264+ passed.
- [ ] **Step 6: Commit** `git commit -m "Phase 5: result contracts, pixelmatch/pngjs, /qa/nf/ fixture pages"`

---

### Task 2: `a11y` (axe + keyboard pass)

**Files:**
- Create: `src/lib/checks/a11y.ts` (pure), `src/lib/actions/builtin/a11y.ts`
- Modify: `src/lib/actions/builtin/index.ts` (register after `headers`), `src/lib/report/rules.ts`, `src/lib/report/model/catalog.ts`
- Test: `tests/unit/a11y.test.ts`

**Interfaces:**
- Consumes: `A11yViolation`, `KeyboardResult`, `A11yPage`, `A11yData` (Task 1).
- Produces:
  - `analyzeTabSequence(focusableSelectors: string[], visited: { selector: string | null; focusVisible: boolean }[]): KeyboardResult`. `visited[i]` is what had focus after Tab press `i`; `null` = body, an iframe or outside the document.
  - `a11yFindings(pages: A11yPage[]): FindingInput[]`, one finding per rule across pages (`occurrences` = pages affected).
  - `a11yAction: ActionDefinition<A11yOptions, A11yData>` with `A11yOptions = { includeAAA: boolean; keyboard: boolean; maxTabs: number }`, defaults `{ includeAAA: false, keyboard: true, maxTabs: 60 }`.

Rules:
- axe: tags `["wcag2a","wcag2aa","wcag21a","wcag21aa"]`, plus `"wcag2aaa"` when `includeAAA`.
  - ruleId `a11y:<axe rule id>`.
  - Severity from axe impact: critical→critical, serious→serious, moderate→moderate, minor→minor.
  - The finding carries axe's `help` as the title, the `helpUrl`, and the first target as `locator`.
- Keyboard:
  - `a11y:keyboard-unreachable` (serious): visible elements that are interactive (`a[href], button, input:not([type=hidden]), select, textarea, [tabindex]:not([tabindex="-1"]), [role=button], [role=link], [onclick]`) but never focused.
  - `a11y:focus-not-visible` (moderate): elements focused with no outline, box-shadow or border change.
  - `a11y:focus-trap` (serious): the same non-null selector 5 or more times in a row while unreached elements remain.
- After the pass: `document.activeElement.blur()` and `scrollTo(0,0)`, so later collectors see the page as it was.
- `RULES` entries: `a11y:color-contrast`, `a11y:image-alt`, `a11y:label`, `a11y:button-name`, `a11y:link-name`, `a11y:keyboard-unreachable`, `a11y:focus-not-visible`, `a11y:focus-trap`.

- [ ] **Step 1: Write the failing tests** `tests/unit/a11y.test.ts`

```ts
it("unreachable = focusable never visited; body/iframe steps ignored", () => {
  const r = analyzeTabSequence(["#a", "#b", "#fake"], [{ selector: "#a", focusVisible: true }, { selector: null, focusVisible: false }, { selector: "#b", focusVisible: false }]);
  expect(r).toEqual({ focusable: 3, reached: 2, unreachable: ["#fake"], noVisibleFocus: ["#b"], trapped: null });
});
it("no focusable elements → nothing flagged", () => {
  expect(analyzeTabSequence([], Array(60).fill({ selector: null, focusVisible: false }))).toMatchObject({ focusable: 0, unreachable: [], trapped: null });
});
it("5× same element with unreached elements left → trap; cycling through all is not", () => {
  expect(analyzeTabSequence(["#m", "#x"], Array(5).fill({ selector: "#m", focusVisible: true })).trapped).toBe("#m");
  expect(analyzeTabSequence(["#a", "#b"], [..."ababab"].map((c) => ({ selector: `#${c}`, focusVisible: true }))).trapped).toBeNull();
});
it("groups axe violations per rule across pages with occurrences", () => {
  const v = { rule: "image-alt", impact: "critical" as const, help: "Images must have alternate text", helpUrl: "https://dequeuniversity.com/rules/axe/4.10/image-alt", nodes: 1, targets: ["img"] };
  const f = a11yFindings([{ pageId: "p1", url: "http://x/a", violations: [v], keyboard: null }, { pageId: "p2", url: "http://x/b", violations: [v], keyboard: null }]);
  expect(f).toHaveLength(1);
  expect(f[0]).toMatchObject({ ruleId: "a11y:image-alt", severity: "critical", occurrences: 2, helpUrl: v.helpUrl });
});
it("collectorSurvivesBrokenPage: afterLoad on a closed page records error, does not throw", async () => { /* collector(ctx).afterLoad(closedPage, pc) resolves; finalize().pages[0].error is a string */ });
```

- [ ] **Step 2: Run** `npx vitest run tests/unit/a11y.test.ts` → FAIL (module not found).
- [ ] **Step 3: Implement `src/lib/checks/a11y.ts`, then `builtin/a11y.ts`** (`kind: "page-collector"`, `category: "Non-functional"`, `dependsOn: ["discover"]`; `parseOptions` validates `maxTabs` as an integer from 1 to 300). Use `new AxeBuilder({ page }).withTags(tags).analyze()`. For the keyboard pass, run `page.keyboard.press("Tab")` up to `min(maxTabs, focusable+10)` times, reading `document.activeElement` (and its computed outline, box-shadow and border) through `page.evaluate`. `summarize`: score = `max(0, 100 - 10*critical - 5*serious - 2*moderate - minor)` over distinct rules; metrics "Pages checked" and "Rules failing". Register it; add the `RULES` and catalog entries.
- [ ] **Step 4: Run** `npx vitest run tests/unit/a11y.test.ts && npm run typecheck` → PASS.
- [ ] **Step 5: Commit** `git commit -m "Phase 5: a11y action (axe per page + keyboard pass)"`

---

### Task 3: `performance` (in-page timings and Core Web Vitals)

**Files:**
- Create: `src/lib/checks/performance.ts` (pure), `src/lib/actions/builtin/performance.ts`
- Modify: `builtin/index.ts`, `rules.ts`, `catalog.ts`
- Test: `tests/unit/performance.test.ts`

**Interfaces:**
- Consumes: `PerfMetrics`, `PerfGrade`, `PerfPage`, `PerformanceData` (Task 1).
- Produces:
  - `gradeMetrics(m: PerfMetrics): PerfPage["grades"]`
  - `performanceFindings(pages: PerfPage[]): FindingInput[]`
  - `performanceAction: ActionDefinition<Record<string, never>, PerformanceData>`

Thresholds (good / needs-improvement / poor; "poor" → severity `serious`, "needs-improvement" → `moderate`, one finding per rule across pages, listing the worst page in `evidence.value`):

| metric | good ≤ | poor > | ruleId |
|---|---|---|---|
| lcpMs | 2500 | 4000 | `performance:slow-lcp` |
| cls | 0.1 | 0.25 | `performance:layout-shift` |
| ttfbMs | 800 | 1800 | `performance:slow-server` |
| transferBytes | 2,000,000 | 5,000,000 | `performance:heavy-page` |
| requests | 80 | 150 | `performance:many-requests` (minor/moderate) |

`domContentLoadedMs` and `loadMs` are recorded only, never graded. A `null` metric is never graded.

- [ ] **Step 1: Write the failing tests**

```ts
it("grades at the boundaries", () => {
  const g = gradeMetrics({ ttfbMs: 800, domContentLoadedMs: 1, loadMs: 1, lcpMs: 4001, cls: 0.1, transferBytes: 2_200_000, requests: 5 });
  expect(g).toEqual({ ttfbMs: "good", lcpMs: "poor", cls: "good", transferBytes: "needs-improvement", requests: "good" });
});
it("null metrics are not graded", () => { expect(gradeMetrics({ ttfbMs: null, domContentLoadedMs: null, loadMs: null, lcpMs: null, cls: null, transferBytes: 0, requests: 0 })).not.toHaveProperty("lcpMs"); });
it("one finding per rule, severity from the worst page", () => {
  const pg = (id: string, ttfb: number) => ({ pageId: id, url: `http://x/${id}`, metrics: { ttfbMs: ttfb, domContentLoadedMs: null, loadMs: null, lcpMs: null, cls: null, transferBytes: 0, requests: 0 }, grades: gradeMetrics({ ttfbMs: ttfb, domContentLoadedMs: null, loadMs: null, lcpMs: null, cls: null, transferBytes: 0, requests: 0 }) });
  const f = performanceFindings([pg("a", 1000), pg("b", 2000)]);
  expect(f).toEqual([expect.objectContaining({ ruleId: "performance:slow-server", severity: "serious", occurrences: 2 })]);
});
it("collectorSurvivesBrokenPage", async () => { /* as in Task 2 */ });
```

- [ ] **Step 2: Run** `npx vitest run tests/unit/performance.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
  - In the first `beforeNavigate` only (keep a boolean), call `page.addInitScript({ content })` with a script that stores the latest `largest-contentful-paint` startTime and the summed `layout-shift` values (excluding `hadRecentInput`) on `window.__seVitals`. Pass it as a string, as `prepareContext` does.
  - In `afterLoad`, read `performance.getEntriesByType("navigation")[0]` (TTFB = `responseStart`, DCL = `domContentLoadedEventEnd`, load = `loadEventEnd`).
  - Also sum `transferSize` over the navigation and resource entries (`requests` = resources + 1), and read `__seVitals`.
  - `summarize`: metrics "Median LCP", "Median TTFB", "Heaviest page".
  - Register it; add the `RULES` and catalog entries (methodology says it's a single unthrottled visit from this machine, not field data, and that Lighthouse isn't used).
- [ ] **Step 4: Run** the unit test and `npm run typecheck` → PASS.
- [ ] **Step 5: Commit** `git commit -m "Phase 5: performance action (timings, LCP, CLS, weight)"`

---

### Task 4: `responsive` (sizes × browsers)

**Files:**
- Create: `src/lib/checks/responsive.ts` (pure), `src/lib/actions/builtin/responsive.ts`
- Modify: `builtin/index.ts`, `rules.ts`, `catalog.ts`
- Test: `tests/unit/responsive.test.ts`

**Interfaces:**
- Consumes: `ResponsiveData`, `ResponsiveCell`, `DeviceSize`, `BrowserName` (Task 1); `authContextOptions`, `prepareContext` (`src/lib/browserContext.ts`); pages from `path.join(ctx.runDir, "sitemap.json")` (`Sitemap.pages: PageRecord[]`, as `form-validation.ts:117` reads them).
- Produces:
  - `DEVICES: DeviceSize[]` = `[{name:"phone",width:390,height:844},{name:"tablet",width:768,height:1024},{name:"desktop",width:1366,height:768}]`
  - `availableBrowsers(wanted: BrowserName[], exists: (b: BrowserName) => boolean): { browsers: BrowserName[]; skipped: { browser: BrowserName; reason: string }[] }`. Chromium is always kept. `exists` is fed with `fs.existsSync(playwright[b].executablePath())`, wrapped in try/catch.
  - `cellFromError(base: Omit<ResponsiveCell, "overflowPx"|"offenders"|"jsErrors"|"error">, err: unknown): ResponsiveCell`
  - `responsiveFindings(cells: ResponsiveCell[]): FindingInput[]`:
    - `responsive:horizontal-overflow` (moderate; one per page, `device` = smallest overflowing size, description lists every overflowing size×browser, and an overflow of 1px or less is ignored);
    - `responsive:browser-only-error` (serious; JS errors on a page in some browsers but not others; `browser` set);
    - `responsive:load-failed` (serious; a cell with `error`).
  - `responsiveAction: ActionDefinition<ResponsiveOptions, ResponsiveData>` with `ResponsiveOptions = { maxPages: number; browsers: string[] }`, defaults `{ maxPages: 10, browsers: ["chromium","firefox","webkit"] }`, `kind: "site"`, `dependsOn: ["discover"]`.

- [ ] **Step 1: Write the failing tests**

```ts
it("keeps chromium, skips missing browsers with a reason", () => {
  const r = availableBrowsers(["chromium", "firefox", "webkit"], (b) => b === "chromium");
  expect(r.browsers).toEqual(["chromium"]);
  expect(r.skipped.map((s) => s.browser)).toEqual(["firefox", "webkit"]);
  expect(r.skipped[0].reason).toMatch(/npx playwright install firefox/);
});
it("one overflow finding per page, smallest device, ≤1px ignored", () => {
  const c = (device: any, overflowPx: number) => ({ pageId: "p", url: "http://x/wide", browser: "chromium" as const, device, overflowPx, offenders: ["div"], jsErrors: [] });
  const f = responsiveFindings([c("phone", 610), c("tablet", 232), c("desktop", 1)]);
  expect(f).toEqual([expect.objectContaining({ ruleId: "responsive:horizontal-overflow", device: "phone", occurrences: 1 })]);
});
it("errors in one browser only → browser-only-error", () => { /* chromium jsErrors [] , webkit jsErrors ["x"] → finding with browser "webkit" */ });
it("cellFromError keeps the cell and records a redacted message", () => {
  expect(cellFromError({ pageId: "p", url: "http://x/a", browser: "firefox", device: "phone" }, new Error("net::ERR at http://x/a?token=1"))).toMatchObject({ overflowPx: 0, error: expect.not.stringContaining("token=1") });
});
```

- [ ] **Step 2: Run** `npx vitest run tests/unit/responsive.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
  - For each available browser: `launch({ headless: ctx.settings.headless })` (Chromium via `ctx.launchBrowser()`).
  - For each device: one context, `prepareContext(await browser.newContext({ viewport, ...authContextOptions(ctx.settings) }))`, wrapped in a request guard as the other actions do (`ctx.safety`).
  - For each of the first `maxPages` pages: `goto` (15 s timeout, `waitUntil: "load"`), collect `pageerror` messages, then evaluate `scrollWidth - clientWidth` plus up to 3 selectors of elements whose `getBoundingClientRect().right > innerWidth + 1`.
  - Take a viewport screenshot to `actions/responsive/shots/<hash(url)>-<browser>-<device>.png`; store it run-relative (`actions/responsive/shots/…`).
  - Check `ctx.signal` between cells; call `ctx.progress` per cell; log each skipped browser with `ctx.log("warn", …)`.
  - `summarize`: metrics "Pages × sizes × browsers", "Overflowing pages", "Browsers".
  - Register it; add the `RULES` and catalog entries.
- [ ] **Step 4: Run** the unit test and `npm run typecheck` → PASS.
- [ ] **Step 5: Commit** `git commit -m "Phase 5: responsive action (phone/tablet/desktop, installed browsers)"`

---

### Task 5: `visual` (screenshot diff against a baseline run)

**Files:**
- Create: `src/lib/checks/visual.ts` (pure, pngjs + pixelmatch), `src/lib/actions/builtin/visual.ts`
- Modify: `builtin/index.ts`, `rules.ts`, `catalog.ts`
- Test: `tests/unit/visual.test.ts`

**Interfaces:**
- Consumes: `VisualData`, `VisualPage`, `VisualStatus` (Task 1); `listRunStates()` (`src/lib/runs/runStore.ts`), `runDir()` (`src/lib/runs/paths.ts`).
- Produces:
  - `pageKey(url: string): string`: path + search, trailing slash removed (same normalisation as `src/lib/checks/links.ts`).
  - `diffImages(a: Buffer, b: Buffer, threshold: number): { diffRatio: number; sizeChanged: boolean; diffPng: Buffer }`. Compares the shared top-left area (`min` width/height); ratio = (differing pixels in the shared area + every pixel outside it) ÷ pixels of the **larger** image.
  - `pickBaseline(runs: { runId: string; url: string; createdAt: string; visualSucceeded: boolean }[], current: { runId: string; url: string; createdAt: string }, explicit?: string): string | null`. Same origin, created earlier, `visualSucceeded`, latest first. An `explicit` id that isn't in the list or is a different origin throws `Error("Baseline run <id> not found for this site")`.
  - `compareToBaseline(current: { key: string; url: string; pageId: string; file: string }[], baseline: { key: string; url: string; file: string }[] | null, diff: (cur: string, base: string) => { diffRatio: number; sizeChanged: boolean }, maxDiffRatio: number): VisualPage[]`
  - `visualFindings(pages: VisualPage[]): FindingInput[]`: `visual:changed` (moderate, one per page, `evidence.value` = ratio as a %), `visual:size-changed` (minor). Statuses `baseline-created`, `new-page` and `missing-page` produce no finding.
  - `visualAction: ActionDefinition<VisualOptions, VisualData>` with `VisualOptions = { baselineRunId: string; threshold: number; maxDiffRatio: number; maskSelectors: string[] }`, defaults `{ baselineRunId: "", threshold: 0.1, maxDiffRatio: 0.01, maskSelectors: [] }`, `kind: "page-collector"`, `dependsOn: ["discover"]`.

Files:
- Current screenshots: `actions/visual/shots/<sha1(key).slice(0,12)>.png` (full page, masked with `page.screenshot({ fullPage: true, mask: maskSelectors.map((s) => page.locator(s)), animations: "disabled" })`).
- Diffs: `actions/visual/diffs/<same>.png`.
- `VisualPage.current` and `diff` are run-relative. `baseline` is `"../<baselineRunId>/actions/visual/shots/<file>"`, resolved by the dashboard through `/api/runs/<baselineRunId>/files/actions/visual/shots/<file>`; store `baselineRunId` and the bare file name, never an absolute path.

- [ ] **Step 1: Write the failing tests** (build PNGs in-memory with `new PNG({ width, height })`)

```ts
it("identical images → 0; one differing pixel in 10×10 → 0.01", () => {
  expect(diffImages(png(10, 10, "#fff"), png(10, 10, "#fff"), 0.1).diffRatio).toBe(0);
  expect(diffImages(png(10, 10, "#fff"), withPixel(png(10, 10, "#fff"), 0, 0, "#000"), 0.1).diffRatio).toBeCloseTo(0.01);
});
it("different heights do not throw and flag sizeChanged", () => {
  const r = diffImages(png(10, 10, "#fff"), png(10, 20, "#fff"), 0.1);
  expect(r).toMatchObject({ sizeChanged: true });
  expect(r.diffRatio).toBeCloseTo(0.5);
});
it("pickBaseline: latest earlier same-origin run with visual; explicit wrong id throws", () => {
  const runs = [
    { runId: "run-1", url: "http://x/", createdAt: "2026-12-01T00:00:00Z", visualSucceeded: true },
    { runId: "run-2", url: "http://x/a", createdAt: "2026-12-01T01:00:00Z", visualSucceeded: true },
    { runId: "run-3", url: "http://y/", createdAt: "2026-12-01T02:00:00Z", visualSucceeded: true },
    { runId: "run-4", url: "http://x/", createdAt: "2026-12-01T03:00:00Z", visualSucceeded: false },
  ];
  const cur = { runId: "run-5", url: "http://x/", createdAt: "2026-12-02T00:00:00Z" };
  expect(pickBaseline(runs, cur)).toBe("run-2");
  expect(pickBaseline(runs, cur, "run-1")).toBe("run-1");
  expect(() => pickBaseline(runs, cur, "run-3")).toThrow(/not found for this site/);
  expect(pickBaseline([], cur)).toBeNull();
});
it("compareToBaseline: no baseline → baseline-created; added/removed pages → new/missing; over threshold → changed", () => {
  const cur = [{ key: "/a", url: "http://x/a", pageId: "p1", file: "a" }, { key: "/new", url: "http://x/new", pageId: "p2", file: "n" }];
  expect(compareToBaseline(cur, null, () => ({ diffRatio: 0, sizeChanged: false }), 0.01).map((p) => p.status)).toEqual(["baseline-created", "baseline-created"]);
  const base = [{ key: "/a", url: "http://x/a", file: "a0" }, { key: "/gone", url: "http://x/gone", file: "g0" }];
  const r = compareToBaseline(cur, base, () => ({ diffRatio: 0.2, sizeChanged: false }), 0.01);
  expect(Object.fromEntries(r.map((p) => [p.key, p.status]))).toEqual({ "/a": "changed", "/new": "new-page", "/gone": "missing-page" });
});
it("collectorSurvivesBrokenPage", async () => { /* as in Task 2 */ });
```

- [ ] **Step 2: Run** `npx vitest run tests/unit/visual.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
  - `afterLoad` takes the masked screenshot (blur the active element and scroll to the top first).
  - `finalize` picks the baseline by reading `listRunStates()` (`visualSucceeded` = the run's `visual` action status is `succeeded`) and loads the baseline's `actions/visual/result.json` `data.pages` (only entries with `current`). It then runs `compareToBaseline` with `diffImages` and writes the diff PNGs.
  - The collector needs `runId` and `url`: take them from the `ctx` passed to `collector(ctx, options)`.
  - `parseOptions`: `threshold` 0–1, `maxDiffRatio` 0–1, `maskSelectors` a string array, `baselineRunId` empty or `isValidRunId`.
  - `summarize`: metrics "Baseline" (run id or "created now"), "Changed pages", "Unchanged".
  - Register it; add the `RULES` and catalog entries.
- [ ] **Step 4: Run** the unit test and `npm run typecheck` → PASS.
- [ ] **Step 5: Commit** `git commit -m "Phase 5: visual action (pixel diff against a baseline run)"`

---

### Task 6: Dashboard tabs, preset and picker

**Files:**
- Create: `src/components/results/NonFunctionalViews.tsx` (`A11yView`, `PerformanceView`, `ResponsiveView`, `VisualView`)
- Modify: `src/components/results/index.ts`, `src/components/run/resultTabs.tsx` (`ACTION_VIEW_IDS` + render branches), `src/components/catalog.ts` (remove the four Phase 5 entries from `PLANNED`), `src/app/page.tsx` (`PRESETS`: add `{ label: "Non-functional", description: "Accessibility, performance, responsive layout and visual changes against an earlier run.", ids: () => ["discover", "a11y", "performance", "responsive", "visual"] }` after "Functional + flows"), `src/components/results/results.css`
- Test: `tests/e2e/a11y.spec.ts` (extend the existing axe audit to the four new tabs)

**Interfaces:**
- Consumes: the four `*Data` types (Task 1); the existing `common.tsx` helpers and table classes (follow `HeadersView.tsx` / `SmokeView.tsx`); images through `/api/runs/<runId>/files/<run-relative path>`.

Views (MVP: one table or grid each, above the action's findings, as the existing tabs do):
- **A11yView:** a table of pages × (violations by impact, keyboard reached/focusable, "trap" badge).
- **PerformanceView:** a table of pages × LCP, CLS, TTFB, weight (MB) and requests, each cell toned good/warn/bad from `grades`.
- **ResponsiveView:** for each page, a row of thumbnails (device × browser) with an "overflow Npx" badge; a note listing `skippedBrowsers`.
- **VisualView:** for each `changed` or `size-changed` page, baseline | current | diff side by side; then counts of unchanged, new and missing pages; a "baseline created" banner when `baselineRunId` is null.

- [ ] **Step 1: Extend `tests/e2e/a11y.spec.ts`** with a case that opens a completed Non-functional run of the fixture's `/qa/nf/` and runs axe on each of the four tabs: `expect(violations).toEqual([])`. (Follow how the file's existing dashboard-tab cases create their run.)
- [ ] **Step 2: Run** `npm run test:e2e -- a11y` → FAIL (tabs don't exist).
- [ ] **Step 3: Build the four views, wire them into `resultTabs.tsx`, add the preset, remove the four `PLANNED` entries.**
- [ ] **Step 4: Run** `npm run test:e2e && npm run typecheck && npm run build` → all pass, build clean.
- [ ] **Step 5: Commit** `git commit -m "Phase 5: dashboard tabs and Non-functional preset"`

---

### Task 7: Acceptance run, docs and status

**Files:**
- Create: `tests/acceptance/nonFunctional.test.ts`
- Modify: `PLAN.md` (Status table, Actions, Verification counts, In progress / Next up, change log, §17 Phase 5 log), `README.md` (one line on the new preset and the optional `npx playwright install firefox webkit`)

**Interfaces:**
- Consumes: `startQaEnv`, `openRun`, `actionStatuses`, `findingsByRule`, `findingIsOn` (`tests/acceptance/helpers.ts`); create runs with `env.manager.createRun({ url: \`${env.site.url}qa/nf/\`, actions: [...], attestation: true, settings: { maxPages: 20, maxDepth: 2 } })` and then `await env.manager.idle()`.

- [ ] **Step 1: Write the test.** Run 1 uses variant `"a"`; run 2 calls `env.site.setVisualVariant("b")`; both with actions `["discover", "a11y", "performance", "responsive", { id: "visual", options: { maskSelectors: ["#now"] } }]`. Assert:
  - every action `succeeded` in both runs;
  - a11y: `a11y:image-alt`, `a11y:label`, `a11y:button-name`, `a11y:color-contrast` and `a11y:keyboard-unreachable` are on `/qa/nf/a11y`; `a11y:focus-not-visible` names `.nofocus`; no finding is on `/qa/nf/clean`;
  - performance: the `/qa/nf/slow` page has `ttfbMs >= 1000` and `transferBytes >= 2_200_000`; `performance:heavy-page` is on `/qa/nf/slow`;
  - responsive: `responsive:horizontal-overflow` is on `/qa/nf/wide` with `device: "phone"`; the `/qa/nf/wide` desktop cell has `overflowPx <= 1`; no overflow on `/qa/nf/clean`; `data.skippedBrowsers` lists any uninstalled browser;
  - visual run 1: `baselineRunId === null`, every page `baseline-created`, no `visual:*` findings;
  - visual run 2: `baselineRunId === run1.runId`; `/qa/nf/changing` is `changed`; every other page, `/qa/nf/` included, is `unchanged` (proves the `#now` mask works);
  - no file in either run folder contains `qa_session` / `demo-session` (`filesContaining`).
- [ ] **Step 2: Run** `npx vitest run --config vitest.acceptance.config.ts tests/acceptance/nonFunctional.test.ts` → PASS (fix the owning task if not).
- [ ] **Step 3: Run the full verification:** `npm run typecheck && npm run build && npm run test:unit && npm run test:acceptance && npm run test:e2e`. Record the counts.
- [ ] **Step 4: Manual smoke:** `./start.sh`, run the Non-functional preset on `http://127.0.0.1:4400/qa/nf/` twice (switching the variant isn't possible by hand, so check that run 2 reports "unchanged"), open each new tab and the Report, then `./stop.sh`.
- [ ] **Step 5: Update `PLAN.md`** (Phase 5 ✅ Done (MVP), the counts, the four decisions above under "Known limits", and the change log) and `README.md`.
- [ ] **Step 6: Commit** `git commit -m "Phase 5 done (MVP): acceptance run, PLAN.md status and log"`

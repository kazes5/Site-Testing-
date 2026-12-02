# Phase 4 brief: flows, logins and input robustness (MVP level)

Site Explorer is an **internal tool built at MVP level** (PLAN.md §13–§14): ship working
features with a few focused tests each plus one smoke run on the fixture. **Safety is still
tested strictly**: dangerous actions never triggered, no mutations on production hosts, no
secrets (cookie values, passwords) in results, events or reports.

Read: this brief, `PLAN.md` (Status, §2.1 flows, §2.2–2.3, §5.2 flow exploration, §6, §7 auth),
`docs/phase2/BRIEF.md` (conventions, git, ports: backend 3204, frontend 3202).

## Start (worktree base)

```bash
git merge --ff-only site-testing-main    # or: git reset --hard site-testing-main if you have no commits
ln -s /home/user/site_explorer/node_modules node_modules   # never npm install
```

Commit checkpoints often (usage limits can pause you). Never push; the lead merges.

## Contracts (lead-owned, already on main)

- `src/lib/auth/types.ts`: `AuthProfileMeta`, `AUTH_PROFILE_NAME`. Storage: `data/auth/<name>.json`
  (Playwright storageState) + `data/auth/<name>.meta.json`; `data/auth/` is gitignored.
- `RunSettings.authProfile` (`src/lib/runs/types.ts`, validated in `RunManager`).
- `src/lib/map/graph.ts`: node kinds `page | modal | state`; edge kinds `link | click | submit`, with `action`, `result` and `status`.
- `src/lib/actions/results.ts`: `FlowState`, `FlowEdge`, `FlowsData`, `SavedFlow`, `FlowTestsData`, `NegativePathsData`, `FuzzData`. Additive fields are fine; mention them in your report.
- Fixture `tests/fixtures/site.ts`, `/qa/app/` section (see its comment block): login, a
  protected dashboard with a modal and tabs, a shop with "Add to cart" (POST), a checkout with
  "Place order" (dangerous), a GET search (escaped) and echo (UNESCAPED), and "Sign out".
  An auth profile = a storageState with cookie `qa_session=demo-session` for the fixture host.
  Exported: `QA_SESSION_COOKIE`.

## Backend developer

**Owns:** `src/lib/auth/**` (except `types.ts`), `src/lib/flows/**`,
`src/lib/actions/builtin/{flows,flow-tests,negative-paths,fuzz}.ts` and registration in
`builtin/index.ts`, `src/app/api/auth-profiles/**`, `src/app/api/flows/**`, applying the
auth profile in `src/lib/browserContext.ts`, `src/lib/crawler.ts` (context creation only),
`src/lib/actions/builtin/{form-validation,links}.ts` (context/request creation only),
`src/lib/map/{graph,outputs}.ts` (merge flow nodes and edges into `graph.json`),
`src/lib/report/rules.ts` (entries for new rule ids) and `src/lib/report/model/catalog.ts`
(method text for the new actions), `tests/unit/{auth,flows,flowTests,negativePaths,fuzz}*.test.ts`.

1. **Auth profiles.**
   - `src/lib/auth/store.ts`: list/read/save/delete, name validation, metadata (origins, cookie count).
   - **Import:** a storageState object, or a cookies list.
   - **Record:** opens a **visible** browser at a login URL; the user logs in; the session is saved when they close the window. It can't run headless; cover the save logic with a unit test.
   - Every browser context of a run uses the profile's storageState when `settings.authProfile` is set. That covers the crawler, form validation, flows and the new actions; `links` request contexts get the cookies too.
   - Cookie values must never appear in results, events, logs, API responses or reports.
2. **API.**
   - `GET /api/auth-profiles` → `{ profiles: AuthProfileMeta[] }`.
   - `POST /api/auth-profiles/import` `{ name, storageState? | cookies?, check? }` → meta, or 400 `{ error, errors[] }`.
   - `POST /api/auth-profiles/record` `{ name, loginUrl }` → meta (long-running request; MVP).
   - `DELETE /api/auth-profiles/<name>`.
   - Saved flows: `GET /api/flows?host=` → `{ flows }`, `POST /api/flows` `{ name, host, startUrl, steps }`, `DELETE /api/flows/<id>`. Stored in `data/flows/<host>.json`.
3. **`flows`** (site, interactive, depends on discover + extract): PLAN §5.2, kept simple.
   - From each crawled page, click candidate buttons, `[role=button]`, tabs and same-origin links not already crawled. Try global elements once.
   - Detect a URL change, a newly visible `role=dialog` / `aria-modal` (a modal node), or a changed `domSignature` (a state node). Capture XHR/fetch calls (redacted).
   - Use guarded contexts (`RequestGuard` in `ctx.safety.interactiveMode`, `ctx.guard.check` before every click), so dangerous elements become `skipped-dangerous` edges.
   - In read-only mode, forms are mapped but not submitted. Caps: options `maxStates` (40), `maxActionsPerState` (15), `maxDepth` (2), plus a time budget.
   - Output `FlowsData`, and merge it into `graph.json` / `map.mmd` / `map.dot`.
4. **`flow-tests`:** flows auto-derived from the graph (shortest click path from the start page to each modal or state, and to pages reached only by clicking) plus saved flows for the host. Compile them to steps, run them in-app with the interpreter (`src/lib/steps/interpreter.ts`), and produce `FlowTestsData`. Export-suite picks up `data.tests` automatically.
5. **`negative-paths`:** for each auto flow, cover back, reload, double-click on a submit or button (look for duplicate mutating requests), and expired session (clear cookies mid-flow, then expect a redirect to login rather than an error page). Respect read-only mode. Produce `NegativePathsData` with findings.
6. **`fuzz`:**
   - Type payloads into text-like fields: long strings, emoji, RTL and zero-width characters, `<b>qa-fuzz</b>`-style markers, quotes.
   - **GET forms may be submitted. POST forms only when the mode is full** (otherwise check client-side behaviour only).
   - Flag 5xx responses, uncaught JS errors, the marker rendered as live HTML (unescaped), and broken layout.
   - On the fixture, `/qa/app/echo` must be flagged as unescaped and `/qa/app/search` must not.
   - Produce `FuzzData` with findings.
7. **Rule ids** for every new finding (e.g. `fuzz:unescaped-output`, `negative-paths:duplicate-request`), with `RULES` entries.
8. **Tests (MVP).** A few focused unit tests per module, plus ONE smoke test. It runs discover + extract + flows + flow-tests + negative-paths + fuzz on `${site.url}qa/app/` with an imported auth profile (cookie `qa_session=demo-session`). It asserts:
   - the modal and the tab state were found;
   - "Place order" and "Sign out" were skipped as dangerous, and `site.dangerousHits` is empty;
   - read-only mode: `site.mutations` is empty, the cart POST was blocked and the login POST was never sent;
   - the echo page is flagged and the search page is not;
   - no `demo-session` string appears anywhere in the run folder.

## Frontend developer

**Owns:** `src/app/settings/**`, `src/app/page.tsx`, `src/app/runs/[runId]/page.tsx`,
`src/components/**`, `tests/fixtures/results/**`.

1. **Settings → "Login sessions".**
   - Lists profiles (name, origins, cookie count, created) with delete.
   - **Import:** paste a storageState JSON or a cookies JSON, or upload a file.
   - **Record:** a name and a login URL, plus a note: "a browser window opens on this computer; log in, then close the window".
   - Never displays cookie values.
2. **New run.**
   - A "Log in with" selector (none / profile) that sends `settings.authProfile`.
   - Presets: add "Functional + flows" (discover, extract, flows, flow-tests, negative-paths) and add fuzz to "Everything".
   - Remove the now-built actions from `PLANNED` in `src/components/catalog.ts`.
3. **Map.**
   - Draw click and submit edges as dashed, styled differently from link edges.
   - Draw modal and state nodes as distinct shapes.
   - Show `skipped-dangerous` edges in red with an explanation in the node details.
   - Edge details show the action and the network calls.
   - "Save path as flow": pick a start node and a target node, preview the steps, give it a name, then `POST /api/flows`.
4. **Result views:** simple tables for flows (states, edges, skipped), flow tests (reuse `TestsView`), negative paths and fuzz.
5. **Tests (MVP):** `tsc`, `next build`, and one quick Playwright check of Settings → import → New run selector → map with flow edges, against mocked APIs or a real run. No accessibility matrices; keep the existing patterns accessible.

## Definition of done

`npx tsc --noEmit` clean; `npx vitest run` green; your smoke check passes; committed in your
worktree (attribution lines as in the Phase 2 brief); short final report: branch, commits,
what works, what's deliberately left out, merge notes.

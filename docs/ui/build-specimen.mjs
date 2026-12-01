// Builds docs/ui/specimen.html: a static page that inlines a copy of src/app/globals.css and
// renders every Phase 2 contract class twice — once with the light tokens and once with the
// dark tokens scoped to a container — so both themes can be checked side by side before the
// real components exist.   node docs/ui/build-specimen.mjs
import { readFileSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "../../src/app/globals.css"), "utf8");

function block(startPattern) {
  const i = css.search(startPattern);
  const open = css.indexOf("{", i);
  let depth = 0;
  for (let j = open; j < css.length; j++) {
    if (css[j] === "{") depth++;
    else if (css[j] === "}" && --depth === 0) return css.slice(open + 1, j);
  }
  throw new Error("unbalanced");
}
const lightTokens = block(/^:root\s*\{/m);
const darkTokens = block(/^:root\[data-theme="dark"\]\s*\{/m);
// Aliases are resolved where they are declared, so re-declare them inside each scope.
const aliases = "--live: var(--ok); --live-bg: var(--ok-bg);";
const scoped = `
/* ---- specimen-only: theme scopes ---- */
.theme-light { ${lightTokens} ${aliases} }
.theme-dark { ${darkTokens} ${aliases} }
.theme-light, .theme-dark {
  color: var(--ink); background-color: var(--paper);
  background-image: linear-gradient(var(--grid-line) 1px, transparent 1px), linear-gradient(90deg, var(--grid-line) 1px, transparent 1px);
  background-size: var(--grid-size) var(--grid-size);
  padding: var(--space-8) var(--space-6); font-family: var(--font-sans);
}
.spec-title { font-family: var(--font-mono); font-size: var(--text-sm); color: var(--ink-dim); margin: 0 0 var(--space-4); text-transform: uppercase; letter-spacing: var(--tracking-caps); }
.spec-row { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; margin-bottom: var(--space-3); }
.spec-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(340px, 100%), 1fr)); gap: var(--space-4); }
.spec-note { font-size: var(--text-sm); color: var(--ink-dim); margin: 0 0 var(--space-3); }
`;

const evidenceImg =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="200"><rect width="480" height="200" fill="#ffffff"/><rect x="0" y="0" width="480" height="28" fill="#1a1d23"/><text x="12" y="19" fill="#e8e6df" font-family="monospace" font-size="12">127.0.0.1/qa/console</text><rect x="24" y="52" width="200" height="14" fill="#d9d7d0"/><rect x="24" y="78" width="320" height="10" fill="#e6e4dd"/><rect x="24" y="96" width="280" height="10" fill="#e6e4dd"/><rect x="24" y="124" width="120" height="44" fill="none" stroke="#a83b32" stroke-width="2" stroke-dasharray="4 3"/><text x="34" y="151" fill="#a83b32" font-family="monospace" font-size="11">img 404</text></svg>`
  );

const content = (S) => `
<div class="app-shell wide">
  <div class="masthead"><h1>Contract specimen</h1><span class="tag">docs/phase2/BRIEF.md · UI contract</span></div>

  <section class="panel">
    <h2>Severity badges <code class="filepath">.sev.sev-&lt;level&gt;</code></h2>
    <div class="spec-row">
      <span class="sev sev-critical">critical</span>
      <span class="sev sev-serious">serious</span>
      <span class="sev sev-moderate">moderate</span>
      <span class="sev sev-minor">minor</span>
      <span class="sev sev-info">info</span>
    </div>
    <h2>Severity distribution bar <code class="filepath">.sev-bar &gt; span.sev-&lt;level&gt;</code></h2>
    <div class="sev-bar" role="img" aria-label="Findings: 1 critical, 3 serious, 5 moderate, 2 minor, 4 info">
      <span class="sev-critical" style="flex-grow:1"></span><span class="sev-serious" style="flex-grow:3"></span><span class="sev-moderate" style="flex-grow:5"></span><span class="sev-minor" style="flex-grow:2"></span><span class="sev-info" style="flex-grow:4"></span>
    </div>
    <ul class="sev-legend" aria-hidden="true">
      <li><span class="sev sev-critical">critical</span><strong>1</strong></li>
      <li><span class="sev sev-serious">serious</span><strong>3</strong></li>
      <li><span class="sev sev-moderate">moderate</span><strong>5</strong></li>
      <li><span class="sev sev-minor">minor</span><strong>2</strong></li>
      <li><span class="sev sev-info">info</span><strong>4</strong></li>
    </ul>
    <p class="spec-note" style="margin-top:12px">Skewed (12 serious, 1 info) and empty:</p>
    <div class="sev-bar" role="img" aria-label="Findings: 12 serious, 1 info"><span class="sev-serious" style="flex-grow:12"></span><span class="sev-info" style="flex-grow:1"></span></div>
    <div class="sev-bar" role="img" aria-label="No findings" style="margin-top:8px"></div>
  </section>

  <div class="spec-grid">
    <section class="panel">
      <h2>Test status <code class="filepath">.test-status</code></h2>
      <div class="spec-row">
        <span class="test-status passed">passed</span>
        <span class="test-status failed">failed</span>
        <span class="test-status skipped">skipped</span>
      </div>
      <h2>Existing badges &amp; pills</h2>
      <div class="spec-row">
        <span class="pill pill-running"><span class="dot" aria-hidden="true"></span>running</span>
        <span class="pill pill-completed">completed</span>
        <span class="pill pill-completed_with_errors">completed with errors</span>
        <span class="pill pill-failed">failed</span>
      </div>
      <div class="spec-row">
        <span class="risk risk-passive">passive</span><span class="risk risk-interactive">interactive</span><span class="risk risk-intrusive">intrusive</span>
        <span class="badge method">POST</span><span class="badge visual">visual</span><span class="badge functional">functional</span><span class="badge high">high</span>
      </div>
    </section>
    <section class="panel">
      <h2>Controls</h2>
      <div class="spec-row">
        <button class="primary">Start run</button><button class="secondary">Cancel</button><button class="primary" disabled>Disabled</button>
        <button class="link-button">Options</button><button class="link-button danger">Delete</button>
      </div>
      <div class="spec-row">
        <button class="chip" aria-pressed="true">Starter tests</button><button class="chip">Map only</button>
        <label class="inline-check"><input type="checkbox" checked> Respect robots.txt</label>
      </div>
      <div class="form-row">
        <div class="field"><label for="u${S}">URL</label><input id="u${S}" placeholder="https://example.com"></div>
        <div class="field"><label for="e${S}">Max pages</label><input id="e${S}" value="abc" aria-invalid="true" aria-describedby="ee${S}"><p class="field-error" id="ee${S}">Enter a number</p></div>
      </div>
    </section>
  </div>

  <section class="panel findings" aria-label="Findings">
    <h2>Findings <code class="filepath">.findings · .findings-toolbar · .findings-table · tr.finding-row · .finding-detail · .finding-evidence</code></h2>
    <div class="findings-toolbar">
      <label>Severity <select><option>All</option><option>critical</option><option>serious</option></select></label>
      <label>Page <input type="search" placeholder="/path"></label>
      <button class="chip" aria-pressed="false">Group by rule</button>
      <span class="count" aria-live="polite">4 findings</span>
    </div>
    <div class="table-scroll" role="region" aria-label="Findings table" tabindex="0">
      <table class="findings-table">
        <thead><tr><th scope="col">Severity</th><th scope="col">Finding</th><th scope="col">Page</th><th scope="col">Rule</th><th scope="col" class="num">Count</th></tr></thead>
        <tbody>
          <tr class="finding-row"><td><span class="sev sev-critical">critical</span></td><td><button aria-expanded="false" aria-controls="fd0${S}">Insecure session cookie “sid”</button></td><td class="mono">/qa/</td><td class="mono-dim">headers:cookie-flags</td><td class="num">1</td></tr>
          <tr class="finding-row"><td><span class="sev sev-serious">serious</span></td><td><button aria-expanded="true" aria-controls="fd1${S}">Link returns 404</button></td><td class="mono">/qa/broken-links</td><td class="mono-dim">links:broken</td><td class="num">1</td></tr>
          <tr class="finding-detail" id="fd1${S}"><td colspan="5">
            <p>The link “Missing page” points to <code>/qa/missing</code>, which returns <strong>404 Not Found</strong>. Visitors who follow it hit a dead end.</p>
            <h3>Recommendation</h3>
            <p class="recommendation">Fix the link target or remove the link. If the page moved, add a 301 redirect.</p>
            <dl><dt>Rule</dt><dd>links:broken</dd><dt>Found on</dt><dd>/qa/broken-links</dd><dt>Locator</dt><dd>role=link[name="Missing page"]</dd></dl>
            <h3>Evidence</h3>
            <pre class="finding-evidence">GET http://127.0.0.1:41234/qa/missing
→ 404 Not Found (12 ms)
content-type: text/html; charset=utf-8</pre>
            <figure class="finding-evidence"><img src="${evidenceImg}" alt="Screenshot of the Console page with the broken image outlined" width="480" height="200"><figcaption>Screenshot · console.png</figcaption></figure>
          </td></tr>
          <tr class="finding-row"><td><span class="sev sev-moderate">moderate</span></td><td><button aria-expanded="false">Missing Content-Security-Policy</button></td><td class="mono">13 pages</td><td class="mono-dim">headers:csp-missing</td><td class="num">13</td></tr>
          <tr class="finding-row"><td><span class="sev sev-minor">minor</span></td><td><button aria-expanded="false">Redirect chain of 2 hops</button></td><td class="mono">/qa/old</td><td class="mono-dim">links:redirect-chain</td><td class="num">1</td></tr>
          <tr class="finding-row"><td><span class="sev sev-info">info</span></td><td><button aria-expanded="false">mailto: link not checked</button></td><td class="mono">/qa/broken-links</td><td class="mono-dim">links:skipped</td><td class="num">1</td></tr>
        </tbody>
      </table>
    </div>
  </section>

  <div class="spec-grid">
    <section class="panel">
      <h2>Case matrix <code class="filepath">table.case-matrix · .case</code></h2>
      <div class="table-scroll" role="region" aria-label="Validation cases for #signup" tabindex="0">
        <table class="case-matrix">
          <thead><tr><th scope="col">Field</th><th scope="col">required-blank</th><th scope="col">bad-format</th><th scope="col">too-short</th><th scope="col">above-max</th></tr></thead>
          <tbody>
            <tr><th scope="row">Email</th><td><span class="case pass" title="error shown">pass</span></td><td><span class="case pass">pass</span></td><td><span class="case skip">skip</span></td><td><span class="case skip">skip</span></td></tr>
            <tr><th scope="row">Password</th><td><span class="case pass">pass</span></td><td><span class="case skip">skip</span></td><td><span class="case fail" title="no error shown">fail</span></td><td><span class="case skip">skip</span></td></tr>
            <tr><th scope="row">Age</th><td><span class="case skip">skip</span></td><td><span class="case skip">skip</span></td><td><span class="case skip">skip</span></td><td><span class="case fail">fail</span></td></tr>
          </tbody>
        </table>
      </div>
    </section>
    <section class="panel">
      <h2>Header matrix <code class="filepath">table.header-matrix · .hdr</code></h2>
      <div class="table-scroll" role="region" aria-label="Security headers per page" tabindex="0">
        <table class="header-matrix">
          <thead><tr><th scope="col">Page</th><th scope="col">CSP</th><th scope="col">HSTS</th><th scope="col">XFO</th><th scope="col">nosniff</th></tr></thead>
          <tbody>
            <tr><th scope="row">/qa/</th><td><span class="hdr missing">missing</span></td><td><span class="hdr missing">missing</span></td><td><span class="hdr missing">missing</span></td><td><span class="hdr missing">missing</span></td></tr>
            <tr><th scope="row">/qa/secure-headers</th><td><span class="hdr weak" title="default-src only">weak</span></td><td><span class="hdr ok">ok</span></td><td><span class="hdr ok">ok</span></td><td><span class="hdr ok">ok</span></td></tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>

  <section class="panel">
    <h2>States <code class="filepath">.state-empty · .state-loading · .state-error</code></h2>
    <div class="state-empty"><h3>No findings</h3><p>Headers checked on 14 pages — nothing to report.</p></div>
    <div class="state-loading" role="status">Loading findings…</div>
    <div class="state-error" role="alert"><h3>Couldn't load results</h3><p>The server returned 500. <button class="link-button">Retry</button></p></div>
  </section>

  <section class="panel">
    <h2>Review gate <code class="filepath">.review-bar</code></h2>
    <p class="spec-note">Sticky to the bottom of the viewport while the panel scrolls; last child of the panel.</p>
    <table class="plan-table"><thead><tr><th scope="col"><span class="visually-hidden">Include</span></th><th scope="col">Test case</th><th scope="col">Type</th></tr></thead>
      <tbody><tr><td><input type="checkbox" checked aria-label="Include: submit empty form"></td><td>Contact form — submit empty form shows errors</td><td><span class="badge functional">functional</span></td></tr>
      <tr><td><input type="checkbox" aria-label="Include: homepage visual"></td><td>Home — visual snapshot</td><td><span class="badge visual">visual</span></td></tr></tbody></table>
    <div class="review-bar" role="region" aria-label="Review">
      <span class="summary"><strong>18</strong> of 24 tests selected</span>
      <div class="actions"><button class="secondary">Cancel run</button><button class="primary">Approve &amp; continue</button></div>
    </div>
  </section>

  <section class="panel">
    <h2>Settings <code class="filepath">.settings-form · .settings-table</code></h2>
    <form class="settings-form" onsubmit="return false">
      <fieldset>
        <legend>Host labels</legend>
        <div class="table-scroll" role="region" aria-label="Host labels" tabindex="0">
          <table class="settings-table">
            <thead><tr><th scope="col">Host</th><th scope="col">Label</th><th scope="col"><span class="visually-hidden">Actions</span></th></tr></thead>
            <tbody>
              <tr><td><input aria-label="Host" value="staging.example.com"></td><td><select aria-label="Label for staging.example.com"><option>staging</option><option>production</option><option>demo</option></select></td><td class="actions"><button type="button" class="link-button danger" aria-label="Remove staging.example.com">Remove</button></td></tr>
              <tr><td><input aria-label="Host" value="www.example.com"></td><td><select aria-label="Label for www.example.com"><option>production</option><option>staging</option><option>demo</option></select></td><td class="actions"><button type="button" class="link-button danger" aria-label="Remove www.example.com">Remove</button></td></tr>
            </tbody>
          </table>
        </div>
        <p style="margin:12px 0 0"><button type="button" class="secondary">Add host</button></p>
      </fieldset>
      <fieldset>
        <legend>Extra dangerous-action terms</legend>
        <div class="field"><label for="t${S}">One term per line</label><textarea id="t${S}" aria-describedby="th${S}">unsubscribe
cancel order</textarea><p class="field-hint" id="th${S}">Buttons and links matching these are never clicked.</p></div>
      </fieldset>
      <div class="form-actions"><button class="primary">Save settings</button><span role="status"><span class="saved">Saved</span></span></div>
    </form>
  </section>
</div>`;

// Landmark labels must be unique on the page, so suffix them with the theme name.
const themed = (S, name) => content(S).replace(/aria-label="([^"]+)"/g, `aria-label="$1 (${name})"`);

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Contract specimen</title>
<style>
/* ===== copy of src/app/globals.css (generated by docs/ui/build-specimen.mjs — do not edit) ===== */
${css}
${scoped}
</style>
</head>
<body>
<a class="skip-link" href="#light">Skip to content</a>
<main id="main">
<div class="theme-light" id="light"><p class="spec-title">Light theme</p>${themed("-l", "light")}</div>
<div class="theme-dark" id="dark"><p class="spec-title">Dark theme</p>${themed("-d", "dark")}</div>
</main>
</body>
</html>
`;
writeFileSync(join(here, "specimen.html"), html);
console.log("wrote docs/ui/specimen.html", html.length, "bytes");

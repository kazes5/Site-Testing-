// OWNER: UI expert (Phase 3).
// Server/client-agnostic React (no hooks, no browser APIs, no Date-of-now, no locale formatting):
// rendered to static HTML for exports (react-dom/server) and directly inside the app at
// /runs/<id>/report. Output is deterministic for a given model, so it hydrates cleanly.
// All styles live in report.css, scoped under .report-doc so they never leak into the app;
// this file does not import the CSS (the in-app page imports it, the HTML renderer inlines it).
//
// Edition rules (PLAN.md §11, docs/ui/GUIDELINES.md §6):
// - client: plain language. Rule ids, locators, requests, evidence snippets, action errors
//   (may carry stack traces), options, run ids and the per-page appendix are NOT rendered at all.
// - technical: everything.
// `React` is imported explicitly so the classic JSX runtime used by tsx/vitest also works.
import React from "react";
import type { Severity } from "../../actions/types";
import type {
  Edition,
  ReportAffected,
  ReportFindingGroup,
  ReportIssue,
  ReportModel,
  ReportPageAppendix,
  ReportScore,
  ReportSection,
  ReportVisual,
} from "../types";

export interface ReportDocumentProps {
  model: ReportModel;
  edition: Edition;
  /** Maps a run-relative file (screenshot, graph image) to a URL: a data URI in exports, /api/runs/<id>/files/… in the app. */
  assetUrl: (runRelativePath: string) => string;
}

type Ctx = { model: ReportModel; edition: Edition; tech: boolean; assetUrl: (p: string) => string };

const SEVERITY_ORDER: Severity[] = ["critical", "serious", "moderate", "minor", "info"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ---------------------------------------------------------------------------------------------
// Formatting helpers (pure, deterministic: UTC, no Intl)
// ---------------------------------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, "0");

export function formatDate(iso: string | undefined | null, withTime = true): string {
  if (!iso) return "not recorded";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const day = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  return withTime ? `${day}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC` : day;
}

export function formatDuration(ms: number | undefined): string {
  if (ms === undefined || ms === null || !Number.isFinite(ms)) return "not recorded";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${pad(s % 60)} s`;
  return `${Math.floor(m / 60)} h ${pad(m % 60)} min`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Path + query for same-origin URLs, the full URL otherwise. */
function shortUrl(url: string | undefined, origin: string): string {
  if (!url) return "";
  try {
    const u = new URL(url);
    const o = new URL(origin);
    if (u.origin === o.origin) return `${u.pathname}${u.search}${u.hash}` || "/";
    return url;
  } catch {
    return url;
  }
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";
}

type Band = { key: "good" | "fair" | "poor" | "none"; word: string };
function scoreBand(score: number | null): Band {
  if (score === null) return { key: "none", word: "Not tested" };
  if (score >= 90) return { key: "good", word: "Good" };
  if (score >= 50) return { key: "fair", word: "Needs work" };
  return { key: "poor", word: "Poor" };
}

const STATUS_WORDS: Record<string, { word: string; tone: "good" | "bad" | "warn" | "neutral" }> = {
  succeeded: { word: "completed", tone: "good" },
  failed: { word: "failed", tone: "bad" },
  skipped: { word: "skipped", tone: "neutral" },
  cancelled: { word: "cancelled", tone: "warn" },
  pending: { word: "not run", tone: "neutral" },
  running: { word: "did not finish", tone: "warn" },
  awaiting_input: { word: "waiting for review", tone: "warn" },
};

const RUN_STATUS_WORDS: Record<string, string> = {
  completed: "Completed",
  completed_with_errors: "Completed with errors",
  failed: "Failed",
  cancelled: "Cancelled",
  interrupted: "Interrupted",
  running: "Running",
  queued: "Queued",
  awaiting_input: "Waiting for review",
};

const NOT_CRAWLED_WORDS: Record<string, string> = {
  robots: "Disallowed by robots.txt",
  filtered: "Excluded by include/exclude filters",
  "template-limit": "Similar pages beyond the per-template limit",
  "max-depth": "Beyond the link-depth limit",
  "max-pages": "Beyond the page limit",
  error: "Failed to load",
  "off-origin": "On another site (not crawled)",
  dangerous: "Looked destructive (not followed)",
};

/** Words in visual table cells that get a status glyph (never colour alone). */
const CELL_TONES: Record<string, "good" | "bad" | "warn" | "neutral"> = {
  pass: "good",
  passed: "good",
  ok: "good",
  yes: "good",
  fail: "bad",
  failed: "bad",
  missing: "bad",
  no: "bad",
  weak: "warn",
  warn: "warn",
  blocked: "warn",
  skip: "neutral",
  skipped: "neutral",
  "n/a": "neutral",
};

function httpStatusText(status: number): { text: string; bad: boolean } {
  if (!status) return { text: "No response", bad: true };
  if (status >= 500) return { text: `Server error (${status})`, bad: true };
  if (status >= 400) return { text: status === 404 ? "Not found (404)" : `Error (${status})`, bad: true };
  if (status >= 300) return { text: `Redirect (${status})`, bad: false };
  return { text: `OK (${status})`, bad: false };
}

// ---------------------------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------------------------

function Sev({ level }: { level: Severity }) {
  return <span className={`rd-sev rd-sev-${level}`}>{level}</span>;
}

function Tone({ tone, children }: { tone: "good" | "bad" | "warn" | "neutral"; children: React.ReactNode }) {
  return <span className={`rd-tone rd-tone-${tone}`}>{children}</span>;
}

function VisuallyHidden({ children }: { children: React.ReactNode }) {
  return <span className="rd-vh">{children}</span>;
}

/** A table in a focusable scroll region (phone width) with a real caption. */
function Table({ caption, className, children }: { caption: string; className?: string; children: React.ReactNode }) {
  return (
    <div className="rd-table-wrap" role="region" aria-label={caption} tabIndex={0}>
      <table className={className ? `rd-table ${className}` : "rd-table"}>
        <caption>{caption}</caption>
        {children}
      </table>
    </div>
  );
}

function Cell({ value }: { value: string | number }) {
  const tone = typeof value === "string" ? CELL_TONES[value.trim().toLowerCase()] : undefined;
  if (!tone) return <>{value}</>;
  return <Tone tone={tone}>{value}</Tone>;
}

function Screenshot({ ctx, file, alt, caption, small }: { ctx: Ctx; file: string; alt: string; caption?: string; small?: boolean }) {
  return (
    <figure className={small ? "rd-shot rd-shot-small" : "rd-shot"}>
      {/* eslint-disable-next-line @next/next/no-img-element -- static export: no next/image */}
      <img src={ctx.assetUrl(file)} alt={alt} loading="lazy" />
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  );
}

function Paragraphs({ text, className }: { text: string; className?: string }) {
  const parts = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return (
    <div className={className}>
      {parts.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Cover
// ---------------------------------------------------------------------------------------------

function Cover({ ctx }: { ctx: Ctx }) {
  const { model, tech } = ctx;
  const { run, safety } = model;
  const branding = !tech ? model.branding : null;
  const date = run.finishedAt ?? run.startedAt ?? model.generatedAt;
  const editionWord = tech ? "Technical edition" : "Client edition";
  const ran = model.actions.filter((a) => a.status !== "pending");
  const envWord = run.hostLabel === "production" ? "Production (live site)" : run.hostLabel === "staging" ? "Staging" : "Demo";
  return (
    <header className="rd-cover">
      <div className="rd-cover-top">
        {branding?.logoDataUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="rd-logo" src={branding.logoDataUrl} alt={branding.clientName ? `${branding.clientName} logo` : "Client logo"} />
        ) : (
          <span className="rd-wordmark">Site Explorer</span>
        )}
        <span className="rd-edition">{editionWord}</span>
      </div>
      <p className="rd-eyebrow">Website test report{branding?.clientName ? ` for ${branding.clientName}` : ""}</p>
      <h1 className="rd-title">
        Website report: <span className="rd-host">{run.host}</span>
      </h1>
      <p className="rd-subtitle">
        {RUN_STATUS_WORDS[run.status] ?? run.status} on {formatDate(date)} · {plural(model.siteMap.pages, "page")} mapped ·{" "}
        {plural(ran.length, "check")} run
      </p>
      {branding?.intro ? <Paragraphs text={branding.intro} className="rd-intro" /> : null}

      <dl className="rd-facts">
        {branding?.clientName ? (
          <div>
            <dt>Prepared for</dt>
            <dd>{branding.clientName}</dd>
          </div>
        ) : null}
        {branding?.preparedBy ? (
          <div>
            <dt>Prepared by</dt>
            <dd>{branding.preparedBy}</dd>
          </div>
        ) : null}
        <div>
          <dt>Site tested</dt>
          <dd className="rd-mono rd-break">{run.url}</dd>
        </div>
        {tech || run.finalOrigin !== originOf(run.url) ? (
          <div>
            <dt>Final origin</dt>
            <dd className="rd-mono rd-break">{run.finalOrigin}</dd>
          </div>
        ) : null}
        <div>
          <dt>Environment</dt>
          <dd>{envWord}</dd>
        </div>
        <div>
          <dt>Tested on</dt>
          <dd>{formatDate(date)}</dd>
        </div>
        <div>
          <dt>Duration</dt>
          <dd>{formatDuration(run.durationMs)}</dd>
        </div>
        <div>
          <dt>Form testing</dt>
          <dd>{safety.interactiveMode === "read-only" ? "Read-only: no forms were submitted" : "Full: forms were submitted"}</dd>
        </div>
        <div>
          <dt>Permission</dt>
          <dd>Owner permission confirmed {formatDate(safety.attestedAt)}</dd>
        </div>
        {tech ? (
          <>
            <div>
              <dt>Run ID</dt>
              <dd className="rd-mono">{run.runId}</dd>
            </div>
            <div>
              <dt>Tool version</dt>
              <dd className="rd-mono">Site Explorer {model.toolVersion}</dd>
            </div>
            <div>
              <dt>Report generated</dt>
              <dd>{formatDate(model.generatedAt)}</dd>
            </div>
            <div>
              <dt>Browser</dt>
              <dd>{run.headless ? "Headless Chromium" : "Visible Chromium (watch mode)"}</dd>
            </div>
          </>
        ) : null}
      </dl>

      {tech ? <CrawlSettings ctx={ctx} /> : <ChecksRun ctx={ctx} />}
    </header>
  );
}

function ChecksRun({ ctx }: { ctx: Ctx }) {
  const list = ctx.model.actions.filter((a) => !a.autoIncluded);
  if (!list.length) return null;
  return (
    <div className="rd-checks">
      <p className="rd-label">Checks in this report</p>
      <ul>
        {list.map((a) => {
          const s = STATUS_WORDS[a.status] ?? { word: a.status, tone: "neutral" as const };
          return (
            <li key={a.id}>
              {a.label} <Tone tone={s.tone}>{s.word}</Tone>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CrawlSettings({ ctx }: { ctx: Ctx }) {
  const s = ctx.model.run.settings;
  return (
    <div className="rd-cover-tech">
      <Table caption="Crawl settings">
        <thead>
          <tr>
            <th scope="col">Setting</th>
            <th scope="col">Value</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Page limit</th>
            <td className="rd-num">{s.maxPages}</td>
          </tr>
          <tr>
            <th scope="row">Link-depth limit</th>
            <td className="rd-num">{s.maxDepth}</td>
          </tr>
          <tr>
            <th scope="row">Delay between pages</th>
            <td className="rd-num">{s.delayMs} ms</td>
          </tr>
          <tr>
            <th scope="row">Respect robots.txt</th>
            <td>{s.respectRobots ? "yes" : "no"}</td>
          </tr>
          <tr>
            <th scope="row">Include patterns</th>
            <td className="rd-mono rd-break">{s.includePatterns?.length ? s.includePatterns.join(", ") : "none"}</td>
          </tr>
          <tr>
            <th scope="row">Exclude patterns</th>
            <td className="rd-mono rd-break">{s.excludePatterns?.length ? s.excludePatterns.join(", ") : "none"}</td>
          </tr>
        </tbody>
      </Table>
      <Table caption="Actions and options">
        <thead>
          <tr>
            <th scope="col">Action</th>
            <th scope="col">Category</th>
            <th scope="col">Status</th>
            <th scope="col">Options</th>
          </tr>
        </thead>
        <tbody>
          {ctx.model.actions.map((a) => {
            const st = STATUS_WORDS[a.status] ?? { word: a.status, tone: "neutral" as const };
            const opts = a.options === undefined || a.options === null ? "" : JSON.stringify(a.options);
            return (
              <tr key={a.id}>
                <th scope="row">
                  {a.label}
                  <span className="rd-code-inline">{a.id}</span>
                  {a.autoIncluded ? <span className="rd-note"> (auto-included dependency)</span> : null}
                </th>
                <td>{a.category}</td>
                <td>
                  <Tone tone={st.tone}>{st.word}</Tone>
                </td>
                <td className="rd-mono rd-break rd-small">{opts && opts !== "{}" ? opts : "defaults"}</td>
              </tr>
            );
          })}
        </tbody>
      </Table>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Contents + production notice
// ---------------------------------------------------------------------------------------------

function Contents({ ctx, sections }: { ctx: Ctx; sections: ReportSection[] }) {
  return (
    <nav className="rd-toc" aria-label="Report contents">
      <p className="rd-label" aria-hidden="true">
        Contents
      </p>
      <ol>
        <li>
          <a href="#rd-summary">Executive summary</a>
        </li>
        <li>
          <a href="#rd-sitemap">Site map</a>
        </li>
        {sections.map((s) => (
          <li key={s.actionId}>
            <a href={`#rd-sec-${slug(s.actionId)}`}>{s.label}</a>
          </li>
        ))}
        {ctx.tech ? (
          <li>
            <a href="#rd-appendix">Appendix: pages</a>
          </li>
        ) : null}
        <li>
          <a href="#rd-method">Methodology &amp; limits</a>
        </li>
      </ol>
    </nav>
  );
}

function ProductionNotice({ ctx }: { ctx: Ctx }) {
  const { safety, run } = ctx.model;
  if (!safety.productionNotice) return null;
  const used: string[] = [];
  if (safety.optIns.formSubmissions) used.push("form submissions allowed");
  if (safety.optIns.intrusive) used.push("intrusive tests allowed");
  return (
    <section className="rd-notice" aria-labelledby="rd-notice-title">
      <h2 id="rd-notice-title" className="rd-notice-title">
        <span aria-hidden="true" className="rd-notice-glyph">
          !
        </span>
        Production notice
      </h2>
      <p>{safety.productionNotice}</p>
      <dl className="rd-facts rd-facts-compact">
        <div>
          <dt>Confirmed host</dt>
          <dd className="rd-mono">{safety.confirmedHost ?? run.host}</dd>
        </div>
        <div>
          <dt>Opt-ins used</dt>
          <dd>{used.length ? used.join(", ") : "none"}</dd>
        </div>
      </dl>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Executive summary
// ---------------------------------------------------------------------------------------------

function ScoreDial({ score }: { score: ReportScore }) {
  const band = scoreBand(score.score);
  const r = 34;
  const c = 2 * Math.PI * r;
  const value = score.score === null ? 0 : Math.max(0, Math.min(100, score.score));
  const dash = (value / 100) * c;
  return (
    <li className={`rd-dial rd-band-${band.key}`}>
      <svg viewBox="0 0 84 84" width="84" height="84" aria-hidden="true" focusable="false">
        <circle className="rd-dial-track" cx="42" cy="42" r={r} />
        {score.score !== null ? (
          <circle
            className="rd-dial-arc"
            cx="42"
            cy="42"
            r={r}
            strokeDasharray={`${dash.toFixed(2)} ${c.toFixed(2)}`}
            transform="rotate(-90 42 42)"
          />
        ) : null}
        <text className="rd-dial-value" x="42" y="42" textAnchor="middle" dominantBaseline="central">
          {score.score === null ? "–" : Math.round(score.score)}
        </text>
      </svg>
      <span className="rd-dial-cat">{score.category}</span>
      <span className="rd-dial-band">
        {band.word}
        <VisuallyHidden>{score.score === null ? "" : `: ${Math.round(score.score)} out of 100`}</VisuallyHidden>
      </span>
    </li>
  );
}

function SeverityBar({ counts, label }: { counts: Record<Severity, number>; label: string }) {
  const total = SEVERITY_ORDER.reduce((a, s) => a + (counts[s] ?? 0), 0);
  const aria = total
    ? `${label}: ${SEVERITY_ORDER.map((s) => `${counts[s] ?? 0} ${s}`).join(", ")}`
    : `${label}: none`;
  return (
    <div className="rd-sevbar-block">
      <div className="rd-sevbar" role="img" aria-label={aria}>
        {SEVERITY_ORDER.filter((s) => (counts[s] ?? 0) > 0).map((s) => (
          <span key={s} className={`rd-seg rd-seg-${s}`} style={{ flexGrow: counts[s] }} />
        ))}
      </div>
      <ul className="rd-sevlegend" aria-hidden="true">
        {SEVERITY_ORDER.map((s) => (
          <li key={s}>
            <Sev level={s} /> <strong>{counts[s] ?? 0}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TestTotals({ tests, caption }: { tests: { passed: number; failed: number; skipped: number }; caption?: string }) {
  const total = tests.passed + tests.failed + tests.skipped;
  if (!total) return <p className="rd-muted">No automated tests were part of {caption ?? "this run"}.</p>;
  return (
    <ul className="rd-tests" aria-label={caption ? `Test results for ${caption}` : "Test results"}>
      <li className="rd-test rd-test-passed">
        <strong>{tests.passed}</strong> <span>passed</span>
      </li>
      <li className="rd-test rd-test-failed">
        <strong>{tests.failed}</strong> <span>failed</span>
      </li>
      <li className="rd-test rd-test-skipped">
        <strong>{tests.skipped}</strong> <span>skipped</span>
      </li>
    </ul>
  );
}

function issueReach(i: { pages: number; occurrences: number }): string {
  return `${plural(i.pages, "page")} affected · ${plural(i.occurrences, "occurrence")}`;
}

function TopIssues({ ctx, issues }: { ctx: Ctx; issues: ReportIssue[] }) {
  if (!issues.length) return <p className="rd-muted">No issues were found by the checks in this run.</p>;
  return (
    <ol className="rd-issues">
      {issues.map((i) => (
        <li key={`${i.rank}-${i.ruleId}`} className="rd-issue">
          <span className="rd-rank" aria-hidden="true">
            {i.rank}
          </span>
          <div className="rd-issue-body">
            <p className="rd-issue-title">
              <Sev level={i.severity} /> <strong>{ctx.tech ? i.title : i.plainTitle}</strong>
              {ctx.tech ? <code className="rd-code-inline">{i.ruleId}</code> : null}
            </p>
            {i.whatItMeans ? <p>{i.whatItMeans}</p> : null}
            {i.recommendation ? (
              <p className="rd-reco">
                <span className="rd-label-inline">Fix:</span> {i.recommendation}
              </p>
            ) : null}
            <p className="rd-meta">{issueReach(i)}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

const PRIORITY: { key: string; word: string; when: string; levels: Severity[] }[] = [
  { key: "now", word: "Fix now", when: "broken for visitors or a security risk", levels: ["critical", "serious"] },
  { key: "next", word: "Fix next", when: "degrades the experience", levels: ["moderate"] },
  { key: "later", word: "Plan for later", when: "good practice", levels: ["minor", "info"] },
];

/** Client edition: the top issues regrouped as a prioritized to-do list. */
function ActionPlan({ issues }: { issues: ReportIssue[] }) {
  const groups = PRIORITY.map((p) => ({ ...p, items: issues.filter((i) => p.levels.includes(i.severity)) })).filter((g) => g.items.length);
  if (!groups.length) return null;
  return (
    <div className="rd-plan">
      {groups.map((g) => (
        <div key={g.key} className={`rd-plan-group rd-plan-${g.key}`}>
          <h4>
            {g.word} <span className="rd-plan-when">({g.when})</span>
          </h4>
          <ol>
            {g.items.map((i) => (
              <li key={i.rank}>
                <strong>{i.plainTitle}.</strong> {i.recommendation}
              </li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
}

function Summary({ ctx }: { ctx: Ctx }) {
  const { summary } = ctx.model;
  const n = summary.narrative;
  const totalFindings = SEVERITY_ORDER.reduce((a, s) => a + (summary.findingCounts[s] ?? 0), 0);
  return (
    <section className="rd-major" id="rd-summary" aria-labelledby="rd-summary-h">
      <h2 id="rd-summary-h">Executive summary</h2>

      <div className="rd-narrative-block">
        {n.source === "ai" ? (
          <p className="rd-ai-label">
            <span aria-hidden="true">✦</span> AI-written summary{n.model ? ` (${n.model})` : ""}. Check it against the findings below.
          </p>
        ) : ctx.tech ? (
          <p className="rd-ai-label rd-ai-label-template">Summary written from the results with a fixed template.</p>
        ) : null}
        <Paragraphs text={n.text} className="rd-narrative" />
      </div>

      <div className="rd-summary-grid">
        <div className="rd-summary-scores">
          <h3>Scores</h3>
          {summary.scores.length ? (
            <ul className="rd-dials">
              {summary.scores.map((s) => (
                <ScoreDial key={s.category} score={s} />
              ))}
            </ul>
          ) : (
            <p className="rd-muted">No scored checks ran.</p>
          )}
          <p className="rd-small rd-muted">Scores run from 0 to 100: 90 and above is good, below 50 is poor. How each score is calculated is under Methodology.</p>
        </div>
        <div className="rd-summary-side">
          <h3>Findings by severity</h3>
          <p className="rd-small rd-muted">{plural(totalFindings, "finding")} in total.</p>
          <SeverityBar counts={summary.findingCounts} label="Findings by severity" />
          <h3>Tests</h3>
          <TestTotals tests={summary.tests} />
        </div>
      </div>

      <h3>{ctx.tech ? "Top issues" : "Top issues to fix"}</h3>
      <p className="rd-small rd-muted">Ranked by severity and by how many pages each issue affects.</p>
      <TopIssues ctx={ctx} issues={summary.topIssues} />

      {!ctx.tech && summary.topIssues.length ? (
        <>
          <h3>Action plan</h3>
          <ActionPlan issues={summary.topIssues} />
        </>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Site map
// ---------------------------------------------------------------------------------------------

function SiteMap({ ctx }: { ctx: Ctx }) {
  const { siteMap: m, run } = ctx.model;
  const notCrawled = Object.entries(m.notCrawled).filter(([, n]) => (n ?? 0) > 0) as [string, number][];
  return (
    <section className="rd-major" id="rd-sitemap" aria-labelledby="rd-sitemap-h">
      <h2 id="rd-sitemap-h">Site map</h2>
      <dl className="rd-stats">
        <div>
          <dt>Pages mapped</dt>
          <dd>{m.pages}</dd>
        </div>
        <div>
          <dt>Found by following links</dt>
          <dd>{m.sources.link}</dd>
        </div>
        <div>
          <dt>Found in the sitemap</dt>
          <dd>{m.sources.sitemap}</dd>
        </div>
        <div>
          <dt>Start pages</dt>
          <dd>{m.sources.seed}</dd>
        </div>
        <div>
          <dt>robots.txt</dt>
          <dd>{m.robotsFound ? "found" : "not found"}</dd>
        </div>
        <div>
          <dt>URLs listed in sitemaps</dt>
          <dd>{m.sitemapUrls}</dd>
        </div>
      </dl>

      {m.graphImage ? (
        <figure className="rd-graph">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={ctx.assetUrl(m.graphImage)} alt={`Diagram of the ${plural(m.pages, "page")} found on ${run.host} and the links between them`} />
          <figcaption>How the pages link to each other. Every page is listed in the table below.</figcaption>
        </figure>
      ) : (
        <p className="rd-muted rd-placeholder">The site-map diagram was not rendered for this report; every page is listed in the table below.</p>
      )}

      {ctx.tech ? (
        <Table caption={`Pages mapped (${m.rows.length})`} className="rd-pages-table">
          <thead>
            <tr>
              <th scope="col">Page</th>
              <th scope="col">URL</th>
              <th scope="col" className="rd-num">
                Status
              </th>
              <th scope="col" className="rd-num">
                Depth
              </th>
              <th scope="col">Found via</th>
              <th scope="col" className="rd-num">
                Findings
              </th>
              <th scope="col" className="rd-num">
                Forms
              </th>
            </tr>
          </thead>
          <tbody>
            {m.rows.map((r) => (
              <tr key={r.pageId}>
                <th scope="row">
                  {ctx.model.pages.some((p) => p.pageId === r.pageId) ? (
                    <a href={`#rd-page-${slug(r.pageId)}`}>{r.title || "(untitled)"}</a>
                  ) : (
                    r.title || "(untitled)"
                  )}
                </th>
                <td className="rd-mono rd-break">{shortUrl(r.url, run.finalOrigin)}</td>
                <td className="rd-num">{r.status >= 400 || !r.status ? <Tone tone="bad">{r.status || "none"}</Tone> : r.status}</td>
                <td className="rd-num">{r.depth}</td>
                <td>{r.foundVia.join(", ")}</td>
                <td className="rd-num">{r.findings}</td>
                <td className="rd-num">{r.forms}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <Table caption={`Pages checked (${m.rows.length})`} className="rd-pages-table">
          <thead>
            <tr>
              <th scope="col">Page</th>
              <th scope="col">Address</th>
              <th scope="col">Loaded</th>
              <th scope="col" className="rd-num">
                Issues
              </th>
            </tr>
          </thead>
          <tbody>
            {m.rows.map((r) => {
              const st = httpStatusText(r.status);
              return (
                <tr key={r.pageId}>
                  <th scope="row">{r.title || "(untitled)"}</th>
                  <td className="rd-mono rd-break">{shortUrl(r.url, run.finalOrigin)}</td>
                  <td>{st.bad ? <Tone tone="bad">{st.text}</Tone> : st.text}</td>
                  <td className="rd-num">{r.findings}</td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}

      {notCrawled.length ? (
        <>
          <h3>Addresses not crawled</h3>
          <ul className="rd-list">
            {notCrawled.map(([reason, n]) => (
              <li key={reason}>
                <strong>{n}</strong> · {NOT_CRAWLED_WORDS[reason] ?? reason}
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <h3>Actions not taken for safety</h3>
      {m.dangerousSkipped.length ? (
        <>
          <p>
            These links and buttons look like they would change or delete something (for example sign out, delete or pay), so they were
            never clicked or submitted.
          </p>
          <Table caption={`Skipped as possibly destructive (${m.dangerousSkipped.length})`}>
            <thead>
              <tr>
                <th scope="col">Element</th>
                <th scope="col">Target</th>
                <th scope="col">Matched term</th>
              </tr>
            </thead>
            <tbody>
              {m.dangerousSkipped.map((d, i) => (
                <tr key={i}>
                  <th scope="row">{d.label ?? "(no label)"}</th>
                  <td className="rd-mono rd-break">{shortUrl(d.url, run.finalOrigin)}</td>
                  <td>“{d.matched}”</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </>
      ) : (
        <p className="rd-muted">No links or buttons were skipped as possibly destructive.</p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// One section per action
// ---------------------------------------------------------------------------------------------

function Metrics({ metrics }: { metrics: ReportSection["metrics"] }) {
  if (!metrics.length) return null;
  const hidden = { good: "(good)", warn: "(needs attention)", bad: "(problem)" } as const;
  return (
    <dl className="rd-metrics">
      {metrics.map((m, i) => (
        <div key={i} className={m.tone ? `rd-metric rd-metric-${m.tone}` : "rd-metric"}>
          <dt>{m.label}</dt>
          <dd>
            {m.value}
            {m.tone ? <VisuallyHidden> {hidden[m.tone]}</VisuallyHidden> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function evidenceText(a: ReportAffected): string | null {
  const parts: string[] = [];
  if (a.evidence?.value !== undefined && a.evidence.value !== "") parts.push(String(a.evidence.value));
  if (a.evidence?.snippet) parts.push(a.evidence.snippet);
  return parts.length ? parts.join("\n") : null;
}

function uniquePages(affected: ReportAffected[]): string[] {
  const seen = new Set<string>();
  for (const a of affected) {
    const key = a.url ?? a.pageId;
    if (key) seen.add(key);
  }
  return [...seen];
}

const CLIENT_PAGE_LIMIT = 8;
const SHOTS_PER_GROUP = 3;

function FindingGroup({ ctx, group, sectionId, index }: { ctx: Ctx; group: ReportFindingGroup; sectionId: string; index: number }) {
  const pages = uniquePages(group.affected);
  const shots = group.affected.filter((a) => a.evidence?.screenshot).slice(0, SHOTS_PER_GROUP);
  const long = ctx.tech && group.affected.length > 6;
  const titleId = `rd-f-${slug(sectionId)}-${index}`;
  const origin = ctx.model.run.finalOrigin;
  return (
    <article className={long ? "rd-finding rd-finding-long" : "rd-finding"} aria-labelledby={titleId}>
      <div className="rd-finding-main">
        <header className="rd-finding-head">
          <Sev level={group.severity} />
          <h4 id={titleId}>{ctx.tech ? group.title : group.plainTitle}</h4>
          <span className="rd-meta">
            {plural(group.occurrences, "occurrence")} on {plural(pages.length, "page")}
          </span>
        </header>
        {ctx.tech ? (
          <p className="rd-finding-ids">
            <span className="rd-label-inline">Rule</span> <code className="rd-code-inline">{group.ruleId}</code>
            {group.plainTitle && group.plainTitle !== group.title ? <span className="rd-muted"> · client wording: “{group.plainTitle}”</span> : null}
          </p>
        ) : null}
        <dl className="rd-explain">
          {group.whatItMeans ? (
            <div>
              <dt>What it means</dt>
              <dd>{group.whatItMeans}</dd>
            </div>
          ) : null}
          {group.whyItMatters ? (
            <div>
              <dt>Why it matters</dt>
              <dd>{group.whyItMatters}</dd>
            </div>
          ) : null}
          {!ctx.tech && group.impact ? (
            <div>
              <dt>Business impact</dt>
              <dd>{group.impact}</dd>
            </div>
          ) : null}
          <div className="rd-explain-reco">
            <dt>Recommendation</dt>
            <dd>
              {group.recommendation || "Review the affected pages and fix the cause."}
              {ctx.tech && group.helpUrl ? (
                <>
                  {" "}
                  <a href={group.helpUrl}>
                    Reference<VisuallyHidden> for {group.title}</VisuallyHidden>
                  </a>
                </>
              ) : null}
            </dd>
          </div>
        </dl>
        {!ctx.tech && pages.length ? (
          <p className="rd-where">
            <span className="rd-label-inline">Where:</span>{" "}
            {pages.slice(0, CLIENT_PAGE_LIMIT).map((p, i) => (
              <React.Fragment key={p}>
                {i ? ", " : ""}
                <span className="rd-mono rd-break">{shortUrl(p, origin)}</span>
              </React.Fragment>
            ))}
            {pages.length > CLIENT_PAGE_LIMIT ? ` and ${plural(pages.length - CLIENT_PAGE_LIMIT, "more page")}` : ""}
          </p>
        ) : null}
      </div>

      {ctx.tech && group.affected.length ? (
        <Table caption={`Affected (${group.affected.length}): ${group.title}`} className="rd-affected">
          <thead>
            <tr>
              <th scope="col">Page</th>
              <th scope="col">Locator</th>
              <th scope="col">Evidence</th>
            </tr>
          </thead>
          <tbody>
            {group.affected.map((a, i) => {
              const ev = evidenceText(a);
              return (
                <tr key={i}>
                  <td className="rd-mono rd-break">{shortUrl(a.url, origin) || a.pageId || "site-wide"}</td>
                  <td className="rd-mono rd-break">{a.locator ?? "–"}</td>
                  <td>
                    {ev ? <pre className="rd-evidence">{ev}</pre> : null}
                    {a.evidence?.request ? <pre className="rd-evidence rd-request">{a.evidence.request}</pre> : null}
                    {!ev && !a.evidence?.request ? (a.evidence?.screenshot ? "screenshot below" : "–") : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      ) : null}

      {shots.length ? (
        <div className="rd-shots">
          {shots.map((a, i) => (
            <Screenshot
              key={i}
              ctx={ctx}
              file={a.evidence!.screenshot!}
              small
              alt={`Screenshot of ${shortUrl(a.url, origin) || "the affected page"} showing: ${ctx.tech ? group.title : group.plainTitle}`}
              caption={shortUrl(a.url, origin) || undefined}
            />
          ))}
        </div>
      ) : null}
    </article>
  );
}

function Visual({ ctx, visual }: { ctx: Ctx; visual: ReportVisual }) {
  if (visual.kind === "screenshot" && visual.file) {
    return <Screenshot ctx={ctx} file={visual.file} alt={visual.title} caption={visual.title} />;
  }
  if (visual.kind === "table" && visual.table) {
    const { columns, rows } = visual.table;
    return (
      <Table caption={visual.title} className="rd-visual-table">
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={i} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, i) =>
                i === 0 ? (
                  <th key={i} scope="row">
                    {cell}
                  </th>
                ) : (
                  <td key={i} className={typeof cell === "number" ? "rd-num" : undefined}>
                    <Cell value={cell} />
                  </td>
                )
              )}
            </tr>
          ))}
        </tbody>
      </Table>
    );
  }
  return null;
}

function ActionSectionView({ ctx, section }: { ctx: Ctx; section: ReportSection }) {
  const id = slug(section.actionId);
  const st = STATUS_WORDS[section.status] ?? { word: section.status, tone: "neutral" as const };
  const visuals = section.visuals.filter((v) => !v.edition || v.edition === ctx.edition);
  const findings = [...section.findings].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
  const counts = SEVERITY_ORDER.reduce((acc, s) => ({ ...acc, [s]: 0 }), {} as Record<Severity, number>);
  for (const f of findings) counts[f.severity] += f.occurrences;
  return (
    <section className="rd-major rd-section" id={`rd-sec-${id}`} aria-labelledby={`rd-sec-${id}-h`}>
      <header className="rd-section-head">
        <h2 id={`rd-sec-${id}-h`}>{section.label}</h2>
        <p className="rd-section-tags">
          <span className="rd-tag">{section.category}</span> <Tone tone={st.tone}>{st.word}</Tone>
        </p>
      </header>
      <p className="rd-method">{section.method}</p>

      {section.error ? (
        <div className="rd-callout rd-callout-bad">
          <p>
            <strong>This check did not finish.</strong> Its results below are incomplete.
          </p>
          {ctx.tech ? <pre className="rd-evidence">{section.error}</pre> : null}
        </div>
      ) : null}
      {section.skipReason ? (
        <div className="rd-callout">
          <p>
            <strong>This check was skipped:</strong> {section.skipReason}
          </p>
        </div>
      ) : null}

      <Metrics metrics={section.metrics} />
      {section.tests ? (
        <>
          <h3>Tests</h3>
          <TestTotals tests={section.tests} caption={section.label} />
        </>
      ) : null}

      {visuals.length ? (
        <>
          <h3>Results in detail</h3>
          {visuals.map((v, i) => (
            <Visual key={i} ctx={ctx} visual={v} />
          ))}
        </>
      ) : null}

      <h3>
        Findings <span className="rd-count">({findings.length ? plural(findings.length, ctx.tech ? "rule" : "issue") : "none"})</span>
      </h3>
      {findings.length ? (
        <>
          {findings.length > 1 ? <SeverityBar counts={counts} label={`${section.label} findings by severity`} /> : null}
          {findings.map((g, i) => (
            <FindingGroup key={`${g.ruleId}-${i}`} ctx={ctx} group={g} sectionId={section.actionId} index={i} />
          ))}
        </>
      ) : (
        <p className="rd-muted">{section.status === "succeeded" ? "Nothing to report: this check found no problems." : "No findings were recorded."}</p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Per-page appendix (technical edition only)
// ---------------------------------------------------------------------------------------------

function AppendixPage({ ctx, page }: { ctx: Ctx; page: ReportPageAppendix }) {
  const id = slug(page.pageId);
  const st = httpStatusText(page.status);
  const findings = [...page.findings].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
  return (
    <section className="rd-page" id={`rd-page-${id}`} aria-labelledby={`rd-page-${id}-h`}>
      <h3 id={`rd-page-${id}-h`}>{page.title || "(untitled)"}</h3>
      <p className="rd-meta">
        <span className="rd-mono rd-break">{page.url}</span> · {st.bad ? <Tone tone="bad">{st.text}</Tone> : st.text} ·{" "}
        <span className="rd-mono">{page.pageId}</span>
      </p>
      <div className="rd-page-body">
        {page.screenshot ? <Screenshot ctx={ctx} file={page.screenshot} alt={`Screenshot of ${page.title || page.url}`} small /> : null}
        <div className="rd-page-detail">
          <h4>Forms</h4>
          {page.forms.length ? (
            page.forms.map((f) => (
              <Table key={f.id} caption={`Form ${f.id}: ${f.method.toUpperCase()} ${shortUrl(f.action, ctx.model.run.finalOrigin) || "(same page)"}`} className="rd-fields">
                <thead>
                  <tr>
                    <th scope="col">Label</th>
                    <th scope="col">Name</th>
                    <th scope="col">Type</th>
                    <th scope="col">Required</th>
                  </tr>
                </thead>
                <tbody>
                  {f.fields.map((fl, i) => (
                    <tr key={i}>
                      <th scope="row">{fl.label ?? "(no label)"}</th>
                      <td className="rd-mono">{fl.name ?? "–"}</td>
                      <td className="rd-mono">{fl.type}</td>
                      <td>{fl.required ? "yes" : "no"}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ))
          ) : (
            <p className="rd-muted">No forms on this page.</p>
          )}
          <h4>Findings on this page</h4>
          {findings.length ? (
            <ul className="rd-page-findings">
              {findings.map((f, i) => (
                <li key={i}>
                  <Sev level={f.severity} /> <span>{f.title}</span> <code className="rd-code-inline">{f.ruleId}</code>
                  {f.locator ? <code className="rd-code-inline rd-break">{f.locator}</code> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="rd-muted">No findings on this page.</p>
          )}
        </div>
      </div>
    </section>
  );
}

function Appendix({ ctx }: { ctx: Ctx }) {
  return (
    <section className="rd-major" id="rd-appendix" aria-labelledby="rd-appendix-h">
      <h2 id="rd-appendix-h">Appendix: pages</h2>
      <p className="rd-muted">Every mapped page with its forms and every finding on it ({plural(ctx.model.pages.length, "page")}).</p>
      {ctx.model.pages.map((p) => (
        <AppendixPage key={p.pageId} ctx={ctx} page={p} />
      ))}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Methodology & limits
// ---------------------------------------------------------------------------------------------

function Methodology({ ctx }: { ctx: Ctx }) {
  const { methodology, summary, safety, run } = ctx.model;
  return (
    <section className="rd-major" id="rd-method" aria-labelledby="rd-method-h">
      <h2 id="rd-method-h">Methodology &amp; limits</h2>
      <h3>How each check works</h3>
      <dl className="rd-defs">
        {methodology.checks.map((c) => (
          <div key={c.actionId}>
            <dt>{c.label}</dt>
            <dd>{c.text}</dd>
          </div>
        ))}
      </dl>

      {summary.scores.length ? (
        <>
          <h3>How the scores are calculated</h3>
          <Table caption="Score basis">
            <thead>
              <tr>
                <th scope="col">Category</th>
                <th scope="col" className="rd-num">
                  Score
                </th>
                <th scope="col">Basis</th>
              </tr>
            </thead>
            <tbody>
              {summary.scores.map((s) => (
                <tr key={s.category}>
                  <th scope="row">{s.category}</th>
                  <td className="rd-num">{s.score === null ? "not tested" : Math.round(s.score)}</td>
                  <td>{s.basis}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </>
      ) : null}

      <h3>Safety and permission</h3>
      <dl className="rd-facts rd-facts-compact">
        <div>
          <dt>Permission confirmed</dt>
          <dd>{formatDate(safety.attestedAt)}</dd>
        </div>
        <div>
          <dt>Environment</dt>
          <dd>{run.hostLabel}</dd>
        </div>
        <div>
          <dt>Form testing</dt>
          <dd>{safety.interactiveMode === "read-only" ? "read-only (invalid inputs only, nothing submitted)" : "full (forms submitted)"}</dd>
        </div>
        <div>
          <dt>Intrusive tests</dt>
          <dd>{safety.intrusiveAllowed ? "allowed for this run" : "not allowed"}</dd>
        </div>
        {safety.confirmedHost ? (
          <div>
            <dt>Host confirmed by typing</dt>
            <dd className="rd-mono">{safety.confirmedHost}</dd>
          </div>
        ) : null}
      </dl>

      <h3>Known limits</h3>
      <ul className="rd-list">
        {methodology.limits.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Document
// ---------------------------------------------------------------------------------------------

export function ReportDocument({ model, edition, assetUrl }: ReportDocumentProps) {
  const ctx: Ctx = { model, edition, tech: edition === "technical", assetUrl };
  return (
    <article className="report-doc" data-edition={edition} lang="en">
      <Cover ctx={ctx} />
      <ProductionNotice ctx={ctx} />
      <Contents ctx={ctx} sections={model.sections} />
      <Summary ctx={ctx} />
      <SiteMap ctx={ctx} />
      {model.sections.map((s) => (
        <ActionSectionView key={s.actionId} ctx={ctx} section={s} />
      ))}
      {ctx.tech && model.pages.length ? <Appendix ctx={ctx} /> : null}
      <Methodology ctx={ctx} />
      <footer className="rd-footer">
        <p>
          Generated {formatDate(model.generatedAt)} by Site Explorer {model.toolVersion}
          {ctx.tech ? (
            <>
              {" "}
              · run <span className="rd-mono">{model.run.runId}</span>
            </>
          ) : null}
          . {ctx.tech ? "Technical edition." : "Client edition."}
        </p>
      </footer>
    </article>
  );
}

export default ReportDocument;

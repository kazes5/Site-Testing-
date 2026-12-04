"use client";

// Phase 6 result views: auth checks, IDOR, injection and rate limits. Simple tables; the
// findings drill-down below each view comes from FindingsTable.
import type { AuthCheckResult, AuthChecksData, IdorData, IdorResult, InjectionData, InjectionResult, RateLimitResult, RateLimitsData } from "@/lib/actions/results";
import type { HostLabel } from "@/lib/runs/types";
import { Stat, StateEmpty, TableScroll } from "./common";
import { ModeBanner } from "./FormValidationView";
import { pathOf, plural } from "./types";

type Tone = "passed" | "failed" | "skipped";

/** A verdict word with the test-status glyph (✓ ✗ –): colour + glyph + text. */
function Verdict({ tone, children }: { tone: Tone; children: string }) {
  return <span className={`test-status ${tone}`}>{children}</span>;
}

function Status({ code }: { code: number | null }) {
  return code === null ? <span className="mono-dim">no response</span> : <span className="mono">{code}</span>;
}

// ---------- auth checks ----------

const AUTH_TONE: Record<AuthCheckResult["verdict"], Tone> = { exposed: "failed", protected: "passed", public: "skipped", error: "skipped" };
const AUTH_ORDER: AuthCheckResult["verdict"][] = ["exposed", "error", "protected", "public"];

export function AuthChecksView({ data }: { data: AuthChecksData }) {
  const count = (v: AuthCheckResult["verdict"]) => data.results.filter((r) => r.verdict === v).length;
  const rows = [...data.results].sort((a, b) => AUTH_ORDER.indexOf(a.verdict) - AUTH_ORDER.indexOf(b.verdict));
  return (
    <div className="rx-view">
      <p className="empty-hint">
        Every page and API URL seen while logged in with “{data.profile}”, requested again without the session (plain GET). Public means it also
        loaded on the anonymous crawl.
      </p>
      <div className="stat-row">
        <Stat label="URLs checked" value={data.checked} />
        <Stat label="Exposed" value={data.exposed} tone={data.exposed ? "bad" : "good"} />
        <Stat label="Protected" value={count("protected")} tone="good" />
        <Stat label="Public" value={count("public")} />
        <Stat label="Errors" value={count("error")} tone={count("error") ? "warn" : undefined} />
      </div>
      {rows.length === 0 ? (
        <StateEmpty>No logged-in URLs to check. Run with a “Log in with” session so the crawl sees protected pages.</StateEmpty>
      ) : (
        <TableScroll label="Auth checks">
          <table className="plan-table">
            <thead>
              <tr>
                <th scope="col">URL</th>
                <th scope="col">Kind</th>
                <th scope="col" className="rx-num">Logged in</th>
                <th scope="col">Logged out</th>
                <th scope="col">Verdict</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.url} className={r.verdict === "exposed" ? "rx-row-bad" : undefined}>
                  <th scope="row" className="mono break">
                    {pathOf(r.url)}
                  </th>
                  <td>
                    <span className="badge">{r.kind}</span>
                  </td>
                  <td className="rx-num">
                    <Status code={r.loggedInStatus} />
                  </td>
                  <td className="break">
                    <Status code={r.loggedOutStatus} />
                    {r.loggedOutRedirect && <span className="mono-dim"> → {pathOf(r.loggedOutRedirect)}</span>}
                  </td>
                  <td>
                    <Verdict tone={AUTH_TONE[r.verdict]}>{r.verdict}</Verdict>
                    {r.note && <div className="rx-case-note">{r.note}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </div>
  );
}

// ---------- IDOR ----------

const IDOR_TONE: Record<IdorResult["verdict"], Tone> = { leaked: "failed", isolated: "passed", inconclusive: "skipped" };
const IDOR_ORDER: IdorResult["verdict"][] = ["leaked", "inconclusive", "isolated"];

export function IdorView({ data }: { data: IdorData }) {
  const rows = [...data.results].sort((a, b) => IDOR_ORDER.indexOf(a.verdict) - IDOR_ORDER.indexOf(b.verdict));
  const isolated = data.results.filter((r) => r.verdict === "isolated").length;
  return (
    <div className="rx-view">
      <p className="empty-hint">
        Object URLs seen as user A (“{data.profileA}”) replayed with user B’s session (“{data.profileB}”). GET requests only. Leaked means B received
        A’s content.
      </p>
      <div className="stat-row">
        <Stat label="Object URLs" value={data.checked} />
        <Stat label="Leaked" value={data.leaked} tone={data.leaked ? "bad" : "good"} />
        <Stat label="Isolated" value={isolated} tone="good" />
        <Stat label="Inconclusive" value={data.results.length - data.leaked - isolated} />
      </div>
      {rows.length === 0 ? (
        <StateEmpty>No object URLs (numeric or uuid ids in the path or query) were seen as user A.</StateEmpty>
      ) : (
        <TableScroll label="IDOR checks">
          <table className="plan-table">
            <thead>
              <tr>
                <th scope="col">URL</th>
                <th scope="col" className="rx-num">User A</th>
                <th scope="col" className="rx-num">User B</th>
                <th scope="col">Same content</th>
                <th scope="col">Verdict</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.url} className={r.verdict === "leaked" ? "rx-row-bad" : undefined}>
                  <th scope="row" className="mono break">
                    {pathOf(r.url)}
                  </th>
                  <td className="rx-num">
                    <Status code={r.ownerStatus} />
                  </td>
                  <td className="rx-num">
                    <Status code={r.otherStatus} />
                  </td>
                  <td>{r.sameContent ? "yes" : "no"}</td>
                  <td>
                    <Verdict tone={IDOR_TONE[r.verdict]}>{r.verdict}</Verdict>
                    {r.note && <div className="rx-case-note">{r.note}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </div>
  );
}

// ---------- injection ----------

const OUTCOME: Record<InjectionResult["outcome"], { tone: Tone; label: string }> = {
  "reflected-unescaped": { tone: "failed", label: "reflected unescaped" },
  "script-executed": { tone: "failed", label: "marker script ran" },
  "sql-error": { tone: "failed", label: "SQL error" },
  escaped: { tone: "passed", label: "escaped" },
  "no-reflection": { tone: "passed", label: "no reflection" },
  skipped: { tone: "skipped", label: "skipped" },
};
const PAYLOAD: Record<InjectionResult["payloadKind"], string> = { "xss-marker": "XSS marker", "sql-quote": "single quote" };

/** "param:q" → "q (URL parameter)"; "field:<locator>" → the locator. */
function targetLabel(target: string): { kind: string; name: string } {
  const i = target.indexOf(":");
  const kind = i < 0 ? "" : target.slice(0, i);
  const name = i < 0 ? target : target.slice(i + 1);
  return { kind: kind === "param" ? "URL parameter" : kind === "field" ? "form field" : kind, name };
}

export function InjectionView({ data, hostLabel }: { data: InjectionData; hostLabel?: HostLabel }) {
  const flagged = data.results.filter((r) => OUTCOME[r.outcome]?.tone === "failed").length;
  const skipped = data.results.filter((r) => r.outcome === "skipped").length;
  const order = (r: InjectionResult) => ["failed", "skipped", "passed"].indexOf(OUTCOME[r.outcome]?.tone ?? "skipped");
  const rows = [...data.results].sort((a, b) => order(a) - order(b));
  return (
    <div className="rx-view">
      <ModeBanner mode={data.mode} hostLabel={hostLabel} />
      <p className="empty-hint">
        Harmless markers only: an inert <code>&lt;b data-qa-inj&gt;</code> tag and a single quote, in URL parameters and GET form fields; POST forms
        only in full mode.
      </p>
      <div className="stat-row">
        <Stat label="Requests sent" value={data.requestsSent} />
        <Stat label="Targets tried" value={data.results.length - skipped} />
        <Stat label="Flagged" value={flagged} tone={flagged ? "bad" : "good"} />
        <Stat label="Skipped" value={skipped} />
      </div>
      {rows.length === 0 ? (
        <StateEmpty>No URL parameters or form fields were found on the mapped pages.</StateEmpty>
      ) : (
        <TableScroll label="Injection checks">
          <table className="plan-table">
            <thead>
              <tr>
                <th scope="col">Target</th>
                <th scope="col">Page</th>
                <th scope="col">Method</th>
                <th scope="col">Payload</th>
                <th scope="col">Outcome</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const t = targetLabel(r.target);
                const o = OUTCOME[r.outcome] ?? { tone: "skipped" as Tone, label: r.outcome };
                return (
                  <tr key={`${r.pageId}-${r.target}-${r.payloadKind}-${i}`} className={o.tone === "failed" ? "rx-row-bad" : undefined}>
                    <th scope="row">
                      <span className="mono break">{t.name}</span> <span className="mono-dim">{t.kind}</span>
                    </th>
                    <td className="mono break">{pathOf(r.url)}</td>
                    <td>
                      <span className="badge method">{r.method}</span>
                    </td>
                    <td>{PAYLOAD[r.payloadKind] ?? r.payloadKind}</td>
                    <td>
                      <Verdict tone={o.tone}>{o.label}</Verdict>
                      {r.note && <div className="rx-case-note">{r.note}</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
      )}
    </div>
  );
}

// ---------- rate limits ----------

const SIGNAL: Record<NonNullable<RateLimitResult["signal"]>, string> = {
  "429": "429 Too Many Requests",
  "retry-after": "Retry-After header",
  captcha: "captcha",
  "lockout-message": "lockout message",
  slowdown: "clear slowdown",
};

/** Attempt statuses as runs: "#1–5 401 · #6–10 429". */
function attemptRuns(statuses: (number | null)[]): string {
  const out: string[] = [];
  let start = 0;
  for (let i = 1; i <= statuses.length; i++) {
    if (i === statuses.length || statuses[i] !== statuses[start]) {
      const range = i - start === 1 ? `#${start + 1}` : `#${start + 1}–${i}`;
      out.push(`${range} ${statuses[start] ?? "no response"}`);
      start = i;
    }
  }
  return out.join(" · ");
}

export function RateLimitsView({ data }: { data: RateLimitsData }) {
  const notThrottled = data.results.filter((r) => !r.throttled).length;
  return (
    <div className="rx-view">
      <p className="empty-hint">
        Up to {plural(data.attemptsPerForm, "invalid attempt")} per form with dummy credentials. Throttled means a 429, a Retry-After header, a captcha,
        a lockout message or a clear slowdown.
      </p>
      <div className="stat-row">
        <Stat label="Forms" value={data.results.length} />
        <Stat label="Requests sent" value={data.requestsSent} />
        <Stat label="Throttled" value={data.results.length - notThrottled} tone="good" />
        <Stat label="Not throttled" value={notThrottled} tone={notThrottled ? "bad" : "good"} />
      </div>
      {data.results.length === 0 ? (
        <StateEmpty>No login-like forms (a password field) were found on the mapped pages.</StateEmpty>
      ) : (
        <TableScroll label="Rate limit checks">
          <table className="plan-table">
            <thead>
              <tr>
                <th scope="col">Form</th>
                <th scope="col" className="rx-num">Attempts</th>
                <th scope="col">Statuses</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {data.results.map((r) => (
                <tr key={`${r.pageId}-${r.url}`} className={r.throttled ? undefined : "rx-row-bad"}>
                  <th scope="row" className="mono break">
                    {pathOf(r.url)}
                  </th>
                  <td className="mono rx-num">{r.attempts}</td>
                  <td className="mono break">{attemptRuns(r.statuses)}</td>
                  <td>
                    {r.throttled ? (
                      <Verdict tone="passed">{r.firstThrottledAt ? `throttled from attempt ${r.firstThrottledAt}` : "throttled"}</Verdict>
                    ) : (
                      <Verdict tone="failed">not throttled</Verdict>
                    )}
                    {r.signal && <div className="rx-case-note">Signal: {SIGNAL[r.signal] ?? r.signal}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </div>
  );
}

"use client";

// Phase 5 dashboard views: accessibility, performance, responsive and visual. Each sits
// above that action's findings in its tab (resultTabs.tsx), like the Phase 2 views.
import type { A11yData, PerfGrade, PerfMetrics, PerformanceData, ResponsiveData, VisualData, VisualPage } from "@/lib/actions/results";
import { Stat, StateEmpty, TableScroll, NewTab, useFileUrl } from "./common";
import { pathOf, plural } from "./types";

const GRADE_TEXT: Record<PerfGrade, string> = { good: "good", "needs-improvement": "needs work", poor: "poor" };

function Grade({ grade }: { grade?: PerfGrade }) {
  if (!grade) return null;
  return <span className={`rx-grade rx-grade-${grade}`}> · {GRADE_TEXT[grade]}</span>;
}

// ---------- a11y ----------
export function A11yView({ data }: { data: A11yData }) {
  if (data.pages.length === 0) return <StateEmpty>No pages were checked.</StateEmpty>;
  const rules = new Set(data.pages.flatMap((p) => p.violations.map((v) => v.rule)));
  const kb = data.pages.filter((p) => p.keyboard && (p.keyboard.unreachable.length || p.keyboard.trapped || p.keyboard.noVisibleFocus.length)).length;
  const count = (p: A11yData["pages"][number], impact: string) => p.violations.filter((v) => v.impact === impact).length;
  return (
    <div className="rx-view">
      <div className="stat-row">
        <Stat label="Pages checked" value={data.pages.length} />
        <Stat label="Rules failing" value={rules.size} tone={rules.size ? "bad" : "good"} />
        <Stat label="Pages with keyboard issues" value={kb} tone={kb ? "warn" : "good"} />
      </div>
      <p className="rx-note">Standard: {data.tags.join(", ")}. Automated checks cover only part of WCAG.</p>
      <TableScroll label="Accessibility results per page">
        <table className="plan-table">
          <thead>
            <tr>
              <th scope="col">Page</th>
              <th scope="col" className="rx-num">Critical</th>
              <th scope="col" className="rx-num">Serious</th>
              <th scope="col" className="rx-num">Moderate</th>
              <th scope="col" className="rx-num">Minor</th>
              <th scope="col">Keyboard</th>
            </tr>
          </thead>
          <tbody>
            {data.pages.map((p) => (
              <tr key={p.pageId}>
                <th scope="row" className="mono">{pathOf(p.url)}</th>
                {p.error ? (
                  <td colSpan={5}>Not checked: {p.error}</td>
                ) : (
                  <>
                    {["critical", "serious", "moderate", "minor"].map((i) => (
                      <td key={i} className="rx-num">{count(p, i)}</td>
                    ))}
                    <td>
                      {p.keyboard
                        ? `${p.keyboard.reached}/${p.keyboard.focusable} reached${p.keyboard.trapped ? " · focus trap" : ""}${p.keyboard.noVisibleFocus.length ? ` · ${plural(p.keyboard.noVisibleFocus.length, "invisible focus", "invisible focus")}` : ""}`
                        : "not run"}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}

// ---------- performance ----------
const fmtMs = (v: number | null) => (v === null ? "n/a" : `${v} ms`);
const COLS: { key: keyof PerfMetrics; label: string; fmt: (m: PerfMetrics) => string }[] = [
  { key: "lcpMs", label: "LCP", fmt: (m) => fmtMs(m.lcpMs) },
  { key: "cls", label: "CLS", fmt: (m) => (m.cls === null ? "n/a" : m.cls.toFixed(2)) },
  { key: "ttfbMs", label: "TTFB", fmt: (m) => fmtMs(m.ttfbMs) },
  { key: "transferBytes", label: "Weight", fmt: (m) => `${(m.transferBytes / 1_000_000).toFixed(2)} MB` },
  { key: "requests", label: "Requests", fmt: (m) => String(m.requests) },
];

export function PerformanceView({ data }: { data: PerformanceData }) {
  if (data.pages.length === 0) return <StateEmpty>No pages were measured.</StateEmpty>;
  const measured = data.pages.filter((p) => p.metrics);
  const poor = measured.filter((p) => Object.values(p.grades).includes("poor")).length;
  return (
    <div className="rx-view">
      <div className="stat-row">
        <Stat label="Pages measured" value={measured.length} />
        <Stat label="Pages with a poor metric" value={poor} tone={poor ? "bad" : "good"} />
      </div>
      <p className="rx-note">One unthrottled visit per page from this machine, graded with Google&apos;s Core Web Vitals thresholds.</p>
      <TableScroll label="Performance per page">
        <table className="plan-table">
          <thead>
            <tr>
              <th scope="col">Page</th>
              {COLS.map((c) => (
                <th key={c.key} scope="col" className="rx-num">{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.pages.map((p) => (
              <tr key={p.pageId}>
                <th scope="row" className="mono">{pathOf(p.url)}</th>
                {p.metrics ? (
                  COLS.map((c) => (
                    <td key={c.key} className="rx-num">
                      {c.fmt(p.metrics!)}
                      <Grade grade={p.grades[c.key]} />
                    </td>
                  ))
                ) : (
                  <td colSpan={COLS.length}>Not measured: {p.error}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}

// ---------- responsive ----------
export function ResponsiveView({ runId, data }: { runId: string; data: ResponsiveData }) {
  const fileUrl = useFileUrl(runId);
  if (data.cells.length === 0) return <StateEmpty>No pages were opened.</StateEmpty>;
  const pages = Array.from(new Map(data.cells.map((c) => [c.pageId, c.url])).entries());
  const overflowing = new Set(data.cells.filter((c) => c.overflowPx > 1).map((c) => c.pageId));
  return (
    <div className="rx-view">
      <div className="stat-row">
        <Stat label="Pages" value={pages.length} />
        <Stat label="Overflowing pages" value={overflowing.size} tone={overflowing.size ? "warn" : "good"} />
        <Stat label="Browsers" value={data.browsers.join(", ")} />
      </div>
      {data.skippedBrowsers.length > 0 && (
        <p className="rx-note">
          Skipped: {data.skippedBrowsers.map((s) => `${s.browser} (${s.reason})`).join("; ")}.
        </p>
      )}
      {pages.map(([pageId, url]) => (
        <section key={pageId} className="rx-resp-page" aria-label={`Screenshots of ${pathOf(url)}`}>
          <h4 className="rx-detail-head mono">{pathOf(url)}</h4>
          <ul className="rx-resp-grid">
            {data.cells
              .filter((c) => c.pageId === pageId)
              .map((c) => (
                <li key={`${c.browser}-${c.device}`} className="rx-resp-cell">
                  <p className="detail-label">
                    {c.device} · {c.browser}
                    {c.overflowPx > 1 ? <strong> · overflows by {c.overflowPx}px</strong> : null}
                    {c.jsErrors.length ? ` · ${plural(c.jsErrors.length, "script error")}` : null}
                  </p>
                  {c.error ? (
                    <p>Failed: {c.error}</p>
                  ) : c.screenshot ? (
                    <a href={fileUrl(c.screenshot)} target="_blank" rel="noreferrer" className="rx-shot-link">
                      <img className="rx-resp-shot" src={fileUrl(c.screenshot)} alt={`${pathOf(url)} on ${c.device} in ${c.browser}`} loading="lazy" />
                      <NewTab />
                    </a>
                  ) : null}
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

// ---------- visual ----------
function Shot({ src, alt, label }: { src: string; alt: string; label: string }) {
  return (
    <figure className="rx-vis-fig">
      <figcaption className="detail-label">{label}</figcaption>
      <a href={src} target="_blank" rel="noreferrer" className="rx-shot-link">
        <img className="rx-vis-shot" src={src} alt={alt} loading="lazy" />
        <NewTab />
      </a>
    </figure>
  );
}

export function VisualView({ runId, data }: { runId: string; data: VisualData }) {
  const fileUrl = useFileUrl(runId);
  const baseUrl = useFileUrl(data.baselineRunId ?? runId);
  if (data.pages.length === 0) return <StateEmpty>No screenshots were taken.</StateEmpty>;
  const count = (s: VisualPage["status"]) => data.pages.filter((p) => p.status === s).length;
  const changed = data.pages.filter((p) => p.status === "changed" || p.status === "size-changed");
  return (
    <div className="rx-view">
      {!data.baselineRunId ? (
        <p className="rx-note">
          <strong>Baseline created.</strong> This is the first run of this site with visual checks, so its screenshots become the baseline. The next run is compared with them.
        </p>
      ) : (
        <p className="rx-note">
          Compared with run <span className="mono">{data.baselineRunId}</span> (pages differing by more than {(data.maxDiffRatio * 100).toFixed(1)}% are flagged).
        </p>
      )}
      <div className="stat-row">
        <Stat label="Changed" value={changed.length} tone={changed.length ? "warn" : "good"} />
        <Stat label="Unchanged" value={count("unchanged")} />
        <Stat label="New pages" value={count("new-page")} />
        <Stat label="Missing pages" value={count("missing-page")} />
      </div>
      {changed.map((p) => (
        <section key={p.key} className="rx-vis-page" aria-label={`Visual change on ${p.key}`}>
          <h4 className="rx-detail-head mono">
            {p.key} · {((p.diffRatio ?? 0) * 100).toFixed(1)}% different{p.status === "size-changed" ? " · size changed" : ""}
          </h4>
          <div className="rx-vis-row">
            {p.baseline && <Shot src={baseUrl(`actions/visual/shots/${p.baseline}`)} alt={`Baseline screenshot of ${p.key}`} label="Baseline" />}
            {p.current && <Shot src={fileUrl(p.current)} alt={`Current screenshot of ${p.key}`} label="Current" />}
            {p.diff && <Shot src={fileUrl(p.diff)} alt={`Differences on ${p.key} highlighted`} label="Difference" />}
          </div>
        </section>
      ))}
      {data.pages.some((p) => p.status === "error") && (
        <p className="rx-note">Not compared: {data.pages.filter((p) => p.status === "error").map((p) => `${p.key} (${p.error})`).join("; ")}</p>
      )}
    </div>
  );
}

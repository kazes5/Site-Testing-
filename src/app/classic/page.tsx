"use client";

import { useState } from "react";
import type { PageRecord, Sitemap, TestPlan, TestCase, TestResult } from "@/lib/types";

type Tab = "plan" | "files" | "results";

// Page -> Component -> ordered test results, for the grouped drill-down view.
function groupResults(results: TestResult[]): Map<string, Map<string, TestResult[]>> {
  const byPage = new Map<string, Map<string, TestResult[]>>();
  for (const r of results) {
    const pageKey = r.pageUrl || r.pageId;
    if (!byPage.has(pageKey)) byPage.set(pageKey, new Map());
    const byComponent = byPage.get(pageKey)!;
    if (!byComponent.has(r.componentName)) byComponent.set(r.componentName, []);
    byComponent.get(r.componentName)!.push(r);
  }
  return byPage;
}

export default function ClassicFlow() {
  const [url, setUrl] = useState("");
  const [maxPages, setMaxPages] = useState(15);
  const [maxDepth, setMaxDepth] = useState(2);
  const [watch, setWatch] = useState(false); // "Watch" mode: visible browser window
  const [runId, setRunId] = useState<string | null>(null);

  const [exploring, setExploring] = useState(false);
  const [pages, setPages] = useState<PageRecord[]>([]);
  const [sitemap, setSitemap] = useState<Sitemap | null>(null);
  const [cookieDismissals, setCookieDismissals] = useState<string[]>([]);

  const [analyzing, setAnalyzing] = useState(false);
  const [plan, setPlan] = useState<TestPlan | null>(null);

  const [tab, setTab] = useState<Tab>("plan");
  const [generatedFiles, setGeneratedFiles] = useState<{ filePath: string; testCount: number }[]>([]);
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<TestResult[]>([]);
  const [runError, setRunError] = useState<string | null>(null);

  async function startExplore() {
    if (!url) return;
    setExploring(true);
    setRunId(null);
    setPages([]);
    setSitemap(null);
    setCookieDismissals([]);
    setPlan(null);
    setGeneratedFiles([]);
    setResults([]);

    const res = await fetch("/api/explore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, maxPages, maxDepth, watch }),
    });
    if (!res.body) {
      setExploring(false);
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split("\n\n");
      buffer = chunks.pop() ?? "";
      for (const chunk of chunks) {
        const line = chunk.replace(/^data: /, "").trim();
        if (!line) continue;
        const event = JSON.parse(line);
        if (event.type === "run_started") {
          setRunId(event.runId);
        } else if (event.type === "page_captured") {
          setPages((prev) => [...prev, event.page]);
        } else if (event.type === "cookie_banner_dismissed") {
          setCookieDismissals((prev) => [...prev, event.url]);
        } else if (event.type === "done") {
          setSitemap(event.sitemap);
        }
      }
    }
    setExploring(false);
  }

  async function runAnalysis() {
    if (!sitemap) return;
    setAnalyzing(true);
    const res = await fetch("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runId: sitemap.runId }),
    });
    const data = await res.json();
    setPlan(data);
    setAnalyzing(false);
    setTab("plan");
  }

  function toggleCase(pageId: string, componentIdx: number, tcId: string) {
    if (!plan) return;
    setPlan({
      ...plan,
      pages: plan.pages.map((p) =>
        p.pageId !== pageId
          ? p
          : {
              ...p,
              components: p.components.map((c, i) =>
                i !== componentIdx
                  ? c
                  : {
                      ...c,
                      testCases: c.testCases.map((tc) =>
                        tc.id !== tcId ? tc : { ...tc, included: !tc.included }
                      ),
                    }
              ),
            }
      ),
    });
  }

  async function generateTests() {
    if (!sitemap || !plan) return;
    const res = await fetch("/api/generate-tests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runId: sitemap.runId, plan }),
    });
    const data = await res.json();
    setGeneratedFiles(data.files ?? []);
    setTab("files");
  }

  async function runTests() {
    setRunning(true);
    setRunError(null);
    try {
      const res = await fetch("/api/run-tests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId: sitemap?.runId, watch }),
      });
      const data = await res.json();
      if (!res.ok) {
        setRunError([data.error, ...(data.details ?? [])].filter(Boolean).join("\n\n"));
        setResults([]);
      } else {
        setResults(data.results ?? []);
      }
    } catch (err: any) {
      // e.g. the connection dropped mid-run — surface it instead of silently
      // leaving the results tab looking like nothing happened.
      setRunError(`Request failed: ${err?.message ?? String(err)}`);
      setResults([]);
    }
    setRunning(false);
    setTab("results");
  }

  return (
    <div className="app-shell">
      <div className="masthead">
        <h1>Classic flow</h1>
        <span className="tag">explore → AI plan → generate → run (moves onto runs in Phase 2)</span>
      </div>

      <section className="panel">
        <h2>1. Explore a site</h2>
        <div className="form-row">
          <div className="field">
            <label htmlFor="classic-url">URL</label>
            <input
              id="classic-url"
              type="url"
              className="url-input"
              placeholder="https://example.com"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={exploring}
            />
          </div>
          <div className="field">
            <label htmlFor="classic-max-pages">Max pages</label>
            <input
              id="classic-max-pages"
              type="number"
              value={maxPages}
              onChange={(e) => setMaxPages(Number(e.target.value))}
              disabled={exploring}
            />
          </div>
          <div className="field">
            <label htmlFor="classic-max-depth">Max depth</label>
            <input
              id="classic-max-depth"
              type="number"
              value={maxDepth}
              onChange={(e) => setMaxDepth(Number(e.target.value))}
              disabled={exploring}
            />
          </div>
          <label className="watch-toggle">
            <input type="checkbox" checked={watch} onChange={(e) => setWatch(e.target.checked)} disabled={exploring} />
            Watch browser
          </label>
          <button className="primary" onClick={startExplore} disabled={exploring || !url}>
            {exploring ? "Exploring…" : "Explore"}
          </button>
          {exploring && (
            <span className="status-live" role="status">
              <span className="dot" aria-hidden />{" "}
              {watch ? "browser window is open — watch it navigate" : "exploring in a headless browser…"}
            </span>
          )}
        </div>
      </section>

      {(pages.length > 0 || exploring) && (
        <section className="panel">
          <h2>Sitemap ({pages.length}{sitemap ? "" : "…"})</h2>
          {cookieDismissals.length > 0 && (
            <p className="empty-hint" role="status">
              Dismissed cookie consent banner on {cookieDismissals.length} page(s)
            </p>
          )}
          <div className="sitemap-grid">
            {pages.map((p) => (
              <div className="page-card" key={p.id}>
                {runId && <img src={`/api/runs/${runId}/files/screenshots/${encodeURIComponent(p.id)}.png`} alt={`Screenshot of ${p.title || p.url}`} />}
                <div className="meta">
                  <div className="title">{p.title || p.id}</div>
                  <div className="url">{p.url}</div>
                </div>
              </div>
            ))}
          </div>
          {sitemap && !plan && (
            <div style={{ marginTop: 16 }}>
              <button className="primary" onClick={runAnalysis} disabled={analyzing}>
                {analyzing ? "Analyzing pages…" : "2. Generate test plan"}
              </button>
            </div>
          )}
        </section>
      )}

      {plan && (
        <section className="panel">
          <div className="tabs" role="group" aria-label="Classic flow steps">
            <button className={tab === "plan" ? "active" : ""} aria-pressed={tab === "plan"} onClick={() => setTab("plan")}>Test Plan</button>
            <button className={tab === "files" ? "active" : ""} aria-pressed={tab === "files"} onClick={() => setTab("files")}>Generated Tests</button>
            <button className={tab === "results" ? "active" : ""} aria-pressed={tab === "results"} onClick={() => setTab("results")}>Results</button>
          </div>

          {tab === "plan" && (
            <div>
              {plan.pages.length > 0 && plan.pages.every((pp) => pp.error) && (
                <p className="error-box" role="alert">
                  Analysis failed on every page — check the server logs and your
                  ANTHROPIC_API_KEY in .env.local (the .env.example placeholder
                  will fail with a 401).
                </p>
              )}
              <table className="plan-table">
                <thead>
                  <tr>
                    <th scope="col" style={{ width: 24 }}>
                      <span className="visually-hidden">Include</span>
                    </th>
                    <th scope="col">Component / Test case</th>
                    <th scope="col" style={{ width: 90 }}>Type</th>
                    <th scope="col" style={{ width: 70 }}>Priority</th>
                    <th scope="col">Expected result</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.pages.map((pp) => (
                    <>
                      <tr className="page-divider" key={pp.pageId}>
                        <td colSpan={5}>{pp.url}</td>
                      </tr>
                      {pp.error && (
                        <tr key={`${pp.pageId}-error`}>
                          <td></td>
                          <td colSpan={4} className="bad">
                            Analysis failed: {pp.error}
                          </td>
                        </tr>
                      )}
                      {pp.components.map((c, ci) => (
                        <>
                          {c.testCases.map((tc: TestCase) => (
                            <tr key={tc.id}>
                              <td>
                                <input
                                  type="checkbox"
                                  checked={tc.included}
                                  onChange={() => toggleCase(pp.pageId, ci, tc.id)}
                                  aria-label={`Include: ${c.name} — ${tc.description}`}
                                />
                              </td>
                              <td>
                                <strong>{c.name}</strong> — {tc.description}
                              </td>
                              <td><span className={`badge ${tc.type}`}>{tc.type}</span></td>
                              <td><span className={`badge ${tc.priority}`}>{tc.priority}</span></td>
                              <td>{tc.expectedResult}</td>
                            </tr>
                          ))}
                        </>
                      ))}
                    </>
                  ))}
                </tbody>
              </table>
              <div style={{ marginTop: 16 }}>
                <button className="primary" onClick={generateTests}>3. Generate Playwright tests</button>
              </div>
            </div>
          )}

          {tab === "files" && (
            <div>
              {generatedFiles.length === 0 ? (
                <p className="empty-hint">No files generated yet — approve the plan and click "Generate Playwright tests".</p>
              ) : (
                <>
                  <ul>
                    {generatedFiles.map((f) => (
                      <li key={f.filePath} style={{ marginBottom: 6 }}>
                        <code className="filepath">{f.filePath}</code> — {f.testCount} test(s)
                      </li>
                    ))}
                  </ul>
                  <button className="primary" onClick={runTests} disabled={running}>
                    {running ? "Running…" : "4. Run tests"}
                  </button>
                </>
              )}
            </div>
          )}

          {tab === "results" && (
            <div>
              {runError ? (
                <pre className="test-error" role="alert">{runError}</pre>
              ) : results.length === 0 ? (
                <p className="empty-hint">No results yet — run the generated tests.</p>
              ) : (
                <>
                  <p className="empty-hint">
                    {results.filter((r) => r.status === "passed").length} passed,{" "}
                    {results.filter((r) => r.status !== "passed").length} failed — expand a row for
                    step-by-step detail
                  </p>
                  {Array.from(groupResults(results)).map(([pageUrl, byComponent]) => (
                    <div className="result-page-group" key={pageUrl}>
                      <div className="page-divider" style={{ fontWeight: 650, padding: "8px 0" }}>
                        {pageUrl}
                      </div>
                      {Array.from(byComponent).map(([componentName, rows]) => (
                        <div key={componentName}>
                          <div className="result-component-name">{componentName}</div>
                          {rows.map((r) => (
                            <details className="result-row" key={r.id}>
                              <summary>
                                <span className={`badge ${r.type}`}>{r.type}</span>
                                <span className={`badge ${r.priority}`}>{r.priority}</span>
                                <span className="desc">{r.description}</span>
                                <span className="duration">{(r.duration / 1000).toFixed(1)}s</span>
                                <span className={`status ${r.status}`}>{r.status.toUpperCase()}</span>
                              </summary>
                              <div className="result-detail">
                                {r.steps.length > 0 && (
                                  <ol className="step-list">
                                    {r.steps.map((s, i) => (
                                      <li key={i}>
                                        <span className={`step-icon ${s.status}`}>
                                          {s.status === "passed" ? "✓" : "✗"}
                                        </span>
                                        <span>
                                          {s.title}
                                          {s.errorMessage && <div className="step-error">{s.errorMessage}</div>}
                                        </span>
                                      </li>
                                    ))}
                                  </ol>
                                )}
                                {r.errorMessage && <div className="test-error">{r.errorMessage}</div>}
                                {r.screenshotPath && (
                                  <img
                                    className="failure-screenshot"
                                    src={`/api/runs/${sitemap?.runId}/files/${r.screenshotPath
                                      .split("/")
                                      .map(encodeURIComponent)
                                      .join("/")}`}
                                    alt={`Failure screenshot for ${r.description}`}
                                  />
                                )}
                              </div>
                            </details>
                          ))}
                        </div>
                      ))}
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

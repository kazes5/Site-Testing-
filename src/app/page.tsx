"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CATEGORY_ORDER, CatalogAction, PLANNED, humanize, prerequisites } from "@/components/catalog";

type OptionValues = Record<string, Record<string, unknown>>;

const PRESETS: { label: string; ids: string[]; note?: string }[] = [
  { label: "Map only", ids: ["discover", "extract"] },
  { label: "Discover only", ids: ["discover"] },
];

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function NewRun() {
  const router = useRouter();
  const params = useSearchParams();
  const [actions, setActions] = useState<CatalogAction[]>([]);
  const [url, setUrl] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set(["discover", "extract"]));
  const [options, setOptions] = useState<OptionValues>({});
  const [openOptions, setOpenOptions] = useState<string | null>(null);
  const [maxPages, setMaxPages] = useState(20);
  const [maxDepth, setMaxDepth] = useState(2);
  const [include, setInclude] = useState("");
  const [exclude, setExclude] = useState("");
  const [delayMs, setDelayMs] = useState(0);
  const [respectRobots, setRespectRobots] = useState(true);
  const [watch, setWatch] = useState(false);
  const [attested, setAttested] = useState(false);
  const [allowSubmissions, setAllowSubmissions] = useState(false);
  const [allowIntrusive, setAllowIntrusive] = useState(false);
  const [confirmHost, setConfirmHost] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    fetch("/api/actions")
      .then((r) => r.json())
      .then((d) => {
        setActions(d.actions);
        setOptions(Object.fromEntries(d.actions.map((a: CatalogAction) => [a.id, { ...a.defaultOptions }])));
      });
  }, []);

  // "Re-run" prefills from an earlier run. Opt-ins and the attestation are never copied:
  // every run asks for them again.
  const from = params.get("from");
  useEffect(() => {
    if (!from) return;
    fetch(`/api/runs/${from}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d?.run) return;
        const run = d.run;
        setUrl(run.url);
        setSelected(new Set(run.actions.filter((a: any) => !a.autoIncluded).map((a: any) => a.id)));
        setOptions((prev) => ({ ...prev, ...Object.fromEntries(run.actions.map((a: any) => [a.id, a.options ?? {}])) }));
        setMaxPages(run.settings.maxPages);
        setMaxDepth(run.settings.maxDepth);
        setInclude((run.settings.includePatterns ?? []).join(", "));
        setExclude((run.settings.excludePatterns ?? []).join(", "));
        setDelayMs(run.settings.delayMs ?? 0);
        setRespectRobots(run.settings.respectRobots ?? true);
        setWatch(run.settings.headless === false);
      });
  }, [from]);

  const locked = useMemo(() => prerequisites(selected, actions), [selected, actions]);
  const effective = useMemo(() => new Set([...selected, ...locked]), [selected, locked]);
  const chosen = actions.filter((a) => effective.has(a.id));
  const needsSubmissionsChoice = chosen.some((a) => a.risk === "interactive");
  const intrusive = chosen.filter((a) => a.risk === "intrusive");
  const host = hostOf(url);
  const needsHostConfirm = allowSubmissions || allowIntrusive || intrusive.length > 0;

  const toggle = (id: string) => {
    if (locked.has(id) && !selected.has(id)) return;
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const byCategory = CATEGORY_ORDER.map((cat) => ({
    cat,
    live: actions.filter((a) => a.category === cat),
    planned: PLANNED.filter((p) => p.category === cat && !actions.some((a) => a.id === p.id)),
  })).filter((g) => g.live.length || g.planned.length);

  async function start() {
    setErrors([]);
    setStarting(true);
    const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
    const body = {
      url: url.trim(),
      actions: chosen.map((a) => ({ id: a.id, options: options[a.id] })),
      settings: {
        maxPages,
        maxDepth,
        includePatterns: list(include),
        excludePatterns: list(exclude),
        delayMs,
        respectRobots,
        headless: !watch,
      },
      attestation: attested,
      optIns: { formSubmissions: allowSubmissions, intrusive: allowIntrusive },
      confirmHost: needsHostConfirm ? confirmHost : undefined,
    };
    try {
      const res = await fetch("/api/runs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) {
        setErrors(data.errors ?? [data.error ?? "Could not start the run"]);
        setStarting(false);
        return;
      }
      router.push(`/runs/${data.runId}`);
    } catch (err: any) {
      setErrors([`Request failed: ${err?.message ?? String(err)}`]);
      setStarting(false);
    }
  }

  return (
    <div className="app-shell">
      <div className="masthead">
        <h1>New run</h1>
        <span className="tag">URL → choose actions → watch → report</span>
      </div>

      <section className="panel">
        <h2>1. Site</h2>
        <div className="field">
          <label htmlFor="url">URL</label>
          <input id="url" className="url-input wide" placeholder="https://example.com" value={url} onChange={(e) => setUrl(e.target.value)} />
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>2. Actions</h2>
          <div className="preset-row">
            {PRESETS.map((p) => (
              <button key={p.label} className="chip" onClick={() => setSelected(new Set(p.ids.filter((id) => actions.some((a) => a.id === id))))}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
        {byCategory.map(({ cat, live, planned }) => (
          <div className="action-group" key={cat}>
            <div className="action-group-title">{cat}</div>
            <div className="action-grid">
              {live.map((a) => {
                const isLocked = locked.has(a.id) && !selected.has(a.id);
                const checked = effective.has(a.id);
                const requiredBy = chosen.filter((c) => c.dependsOn.includes(a.id)).map((c) => c.label);
                const optKeys = Object.keys(a.defaultOptions ?? {});
                return (
                  <div className={`action-card ${checked ? "on" : ""}`} key={a.id}>
                    <label className="action-card-head">
                      <input type="checkbox" checked={checked} disabled={isLocked} onChange={() => toggle(a.id)} aria-label={a.label} />
                      <span className="action-label">{a.label}</span>
                      <span className={`risk risk-${a.risk}`}>{a.risk}</span>
                    </label>
                    <p className="action-desc">{a.description}</p>
                    {isLocked && <p className="action-note">Required by {requiredBy.join(", ")}</p>}
                    {optKeys.length > 0 && (
                      <>
                        <button className="link-button" onClick={() => setOpenOptions(openOptions === a.id ? null : a.id)}>
                          {openOptions === a.id ? "Hide options" : "Options"}
                        </button>
                        {openOptions === a.id && (
                          <div className="action-options">
                            {optKeys.map((k) => {
                              const v = options[a.id]?.[k];
                              const set = (val: unknown) => setOptions((o) => ({ ...o, [a.id]: { ...o[a.id], [k]: val } }));
                              return typeof v === "boolean" ? (
                                <label key={k} className="inline-check">
                                  <input type="checkbox" checked={v} onChange={(e) => set(e.target.checked)} /> {humanize(k)}
                                </label>
                              ) : (
                                <label key={k} className="field compact">
                                  <span>{humanize(k)}</span>
                                  <input type="number" value={Number(v ?? 0)} onChange={(e) => set(Number(e.target.value))} />
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
              {planned.map((p) => (
                <div className="action-card planned" key={p.id} title={`Arrives in Phase ${p.phase}`}>
                  <div className="action-card-head">
                    <input type="checkbox" disabled aria-label={`${p.label} (Phase ${p.phase})`} />
                    <span className="action-label">{p.label}</span>
                    <span className={`risk risk-${p.risk}`}>{p.risk}</span>
                  </div>
                  <p className="action-note">Phase {p.phase}</p>
                </div>
              ))}
            </div>
          </div>
        ))}
        <p className="empty-hint">
          AI test plans and Playwright test generation are still in the <a href="/classic">classic flow</a> until Phase 2.
        </p>
      </section>

      <section className="panel">
        <h2>3. Crawl settings</h2>
        <div className="form-row">
          <label className="field">
            <span className="field-label">Max pages</span>
            <input type="number" min={1} max={1000} value={maxPages} onChange={(e) => setMaxPages(Number(e.target.value))} />
          </label>
          <label className="field">
            <span className="field-label">Max depth</span>
            <input type="number" min={0} max={10} value={maxDepth} onChange={(e) => setMaxDepth(Number(e.target.value))} />
          </label>
          <label className="field">
            <span className="field-label">Delay between pages (ms)</span>
            <input type="number" min={0} max={10000} step={100} value={delayMs} onChange={(e) => setDelayMs(Number(e.target.value))} />
          </label>
          <label className="field">
            <span className="field-label">Only paths containing</span>
            <input placeholder="/docs, /blog" value={include} onChange={(e) => setInclude(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Skip paths containing</span>
            <input placeholder="/admin, /cart" value={exclude} onChange={(e) => setExclude(e.target.value)} />
          </label>
        </div>
        <div className="check-row">
          <label className="inline-check">
            <input type="checkbox" checked={respectRobots} onChange={(e) => setRespectRobots(e.target.checked)} /> Respect robots.txt
          </label>
          <label className="inline-check">
            <input type="checkbox" checked={watch} onChange={(e) => setWatch(e.target.checked)} /> Watch browser (visible window)
          </label>
        </div>
      </section>

      <section className="panel safety">
        <h2>4. Permission & safety</h2>
        <label className="inline-check strong">
          <input type="checkbox" checked={attested} onChange={(e) => setAttested(e.target.checked)} />I own this site or have permission to test it.
        </label>
        <p className="empty-hint">Crawling sites you don&apos;t own or have permission to test may violate their terms.</p>

        {needsSubmissionsChoice && (
          <label className="inline-check">
            <input type="checkbox" checked={allowSubmissions} onChange={(e) => setAllowSubmissions(e.target.checked)} />
            Allow form submissions on this site (production sites are read-only otherwise)
          </label>
        )}
        {intrusive.length > 0 && (
          <div className="warning-box">
            <strong>Intrusive actions selected:</strong> {intrusive.map((a) => a.label).join(", ")}. These send attack payloads or bursts of
            requests.
            <label className="inline-check">
              <input type="checkbox" checked={allowIntrusive} onChange={(e) => setAllowIntrusive(e.target.checked)} />
              Run intrusive tests against this site
            </label>
          </div>
        )}
        {needsHostConfirm && (
          <label className="field">
            <span className="field-label">Type the hostname to confirm{host ? `: ${host}` : ""}</span>
            <input value={confirmHost} onChange={(e) => setConfirmHost(e.target.value)} placeholder={host || "example.com"} />
          </label>
        )}
      </section>

      {errors.length > 0 && (
        <div className="error-box" role="alert">
          <ul>
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="start-bar">
        <span className="empty-hint">
          {chosen.length} action{chosen.length === 1 ? "" : "s"} · up to {maxPages} pages · {watch ? "visible browser" : "headless"}
        </span>
        <button className="primary" onClick={start} disabled={starting || !url.trim() || chosen.length === 0 || !attested}>
          {starting ? "Starting…" : "Start run"}
        </button>
      </div>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <NewRun />
    </Suspense>
  );
}

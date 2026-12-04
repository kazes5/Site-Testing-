"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CATEGORY_ORDER, CatalogAction, PLANNED, blockedActions, humanize, intrusiveSummary, prerequisites } from "@/components/catalog";
import type { AuthProfileMeta } from "@/lib/auth/types";

type OptionValues = Record<string, Record<string, unknown>>;

interface Preset {
  label: string;
  description: string;
  ids: (actions: CatalogAction[]) => string[];
}

const PRESETS: Preset[] = [
  {
    label: "Starter tests",
    description: "Recommended first: map the site, then smoke, link, form-validation and header checks.",
    ids: () => ["discover", "extract", "smoke", "links", "form-validation", "headers"],
  },
  {
    label: "Test generation",
    description: "AI-suggested test cases, your review, then an exported Playwright suite and a run of it.",
    ids: () => ["discover", "ai-plan", "review", "export-suite", "run-suite"],
  },
  {
    label: "Functional + flows",
    description: "Map the site, click through buttons, tabs and dialogs, replay the flows as tests and disturb them (back, reload, double-click, expired session).",
    ids: () => ["discover", "extract", "flows", "flow-tests", "negative-paths"],
  },
  {
    label: "Non-functional",
    description: "Accessibility, performance, responsive layout and visual changes against an earlier run.",
    ids: () => ["discover", "a11y", "performance", "responsive", "visual"],
  },
  {
    label: "Security (permission required)",
    description: "Header checks, pages and APIs reachable when logged out, cross-user access (IDOR), harmless injection markers and login rate limits. Needs the intrusive opt-in, the typed hostname and two login sessions.",
    ids: () => ["headers", "auth-checks", "idor", "injection", "rate-limits"],
  },
  { label: "Map only", description: "Discover pages and extract fields, buttons and forms.", ids: () => ["discover", "extract"] },
  {
    label: "Everything passive",
    description: "Every available action that only reads pages and doesn't pause for input.",
    // AI cases are only useful with the review gate, which pauses the run, so both stay out.
    ids: (actions) => actions.filter((a) => a.risk === "passive" && a.kind !== "gate" && a.id !== "ai-plan").map((a) => a.id),
  },
  {
    label: "Everything",
    description: "Every available passive and interactive action, flows and fuzzing included. Nothing intrusive, and no pause for review.",
    ids: (actions) => [
      ...actions.filter((a) => a.risk !== "intrusive" && a.kind !== "gate" && a.id !== "ai-plan").map((a) => a.id),
      ...(actions.some((a) => a.id === "fuzz") ? [] : ["fuzz"]),
    ],
  },
];

function OptionInput({ name, value, onChange }: { name: string; value: unknown; onChange: (v: unknown) => void }) {
  if (typeof value === "boolean") {
    return (
      <label className="inline-check">
        <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} /> {humanize(name)}
      </label>
    );
  }
  if (typeof value === "number") {
    return (
      <label className="field compact">
        <span>{humanize(name)}</span>
        <input type="number" value={Number.isFinite(value) ? value : 0} onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))} />
      </label>
    );
  }
  if (typeof value === "string" || (Array.isArray(value) && value.every((v) => typeof v === "string"))) {
    const isList = Array.isArray(value);
    return (
      <label className="field compact">
        <span>
          {humanize(name)}
          {isList ? " (comma-separated)" : ""}
        </span>
        <input
          type="text"
          value={isList ? (value as string[]).join(", ") : (value as string)}
          onChange={(e) =>
            onChange(
              isList
                ? e.target.value
                    .split(",")
                    .map((x) => x.trim())
                    .filter(Boolean)
                : e.target.value
            )
          }
        />
      </label>
    );
  }
  // Objects and nulls keep their defaults; they're not editable here.
  return (
    <div className="field compact">
      <span>{humanize(name)}</span> <code className="mono-dim">{JSON.stringify(value)}</code>
    </div>
  );
}

/** The idor option `secondProfile`: user B's saved session, never the run's "Log in with" profile. */
function SecondSessionSelect({
  id,
  value,
  profiles,
  authProfile,
  onChange,
}: {
  id: string;
  value: unknown;
  profiles: AuthProfileMeta[] | null;
  authProfile: string;
  onChange: (v: string | null) => void;
}) {
  const current = typeof value === "string" ? value : "";
  const choices = (profiles ?? []).filter((p) => p.name !== authProfile);
  const hintId = `${id}-hint`;
  return (
    <div className="field compact">
      <label htmlFor={id}>Second login session</label>
      <select id={id} value={current} onChange={(e) => onChange(e.target.value || null)} aria-describedby={hintId}>
        <option value="">Choose a session…</option>
        {choices.map((p) => (
          <option key={p.name} value={p.name}>
            {p.name} · {p.origins.map(hostOf).filter(Boolean).join(", ") || "no origins"}
          </option>
        ))}
        {current && profiles && !choices.some((p) => p.name === current) && <option value={current}>{current} (not available)</option>}
      </select>
      <span id={hintId} className="field-hint">
        {choices.length === 0
          ? "No other saved login session. Import one for a second user in Settings."
          : "User B: their session replays user A’s object URLs. Excludes the “Log in with” session."}
      </span>
    </div>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** A hint when the chosen session has no cookies for the site being tested. */
function authWarning(name: string, profiles: AuthProfileMeta[] | null, host: string): string | null {
  if (!name || !profiles) return null;
  const p = profiles.find((x) => x.name === name);
  if (!p) return `The session “${name}” no longer exists; choose another or None.`;
  if (host && !p.origins.some((o) => {
    const h = hostOf(o);
    return h === host || host.endsWith(`.${h}`) || h.endsWith(`.${host}`);
  }))
    return `“${name}” has no cookies for ${host} (it covers ${p.origins.map(hostOf).join(", ") || "no origins"}). The run will likely stay logged out.`;
  return null;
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
  const errorRef = useRef<HTMLDivElement>(null);
  const [starting, setStarting] = useState(false);
  const [presetNote, setPresetNote] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<AuthProfileMeta[] | null>(null);
  const [authProfile, setAuthProfile] = useState("");

  useEffect(() => {
    fetch("/api/actions")
      .then((r) => r.json())
      .then((d) => {
        setActions(d.actions);
        setOptions(Object.fromEntries(d.actions.map((a: CatalogAction) => [a.id, { ...a.defaultOptions }])));
      });
  }, []);

  // Saved login sessions for the "Log in with" selector. A failure leaves just "None".
  useEffect(() => {
    fetch("/api/auth-profiles", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { profiles: [] }))
      .then((d) => setProfiles(Array.isArray(d?.profiles) ? d.profiles : []))
      .catch(() => setProfiles([]));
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
        setAuthProfile(run.settings.authProfile ?? "");
      });
  }, [from]);

  const blocked = useMemo(() => blockedActions(actions), [actions]);
  const locked = useMemo(() => prerequisites(selected, actions), [selected, actions]);
  const effective = useMemo(() => new Set([...selected, ...locked]), [selected, locked]);
  const chosen = actions.filter((a) => effective.has(a.id) && !blocked.has(a.id));
  const blockedSelected = actions.filter((a) => selected.has(a.id) && blocked.has(a.id));
  // Injection tries POST forms only in full mode, which the form-submissions opt-in turns on.
  const needsSubmissionsChoice = chosen.some((a) => a.risk === "interactive" || a.id === "injection");
  const intrusive = chosen.filter((a) => a.risk === "intrusive");
  const host = hostOf(url);
  const needsHostConfirm = allowSubmissions || allowIntrusive || intrusive.length > 0;
  const intrusivePlan = intrusive.map((a) => ({ id: a.id, ...intrusiveSummary(a, options[a.id], { authProfile, allowSubmissions }) }));

  // User B can't be the run's own session: clear the IDOR choice when "Log in with" takes it.
  useEffect(() => {
    if (authProfile && options.idor?.secondProfile === authProfile) setOptions((o) => ({ ...o, idor: { ...o.idor, secondProfile: null } }));
  }, [authProfile, options.idor?.secondProfile]);

  const toggle = (id: string) => {
    if (blocked.has(id) && !selected.has(id)) return;
    if (locked.has(id) && !selected.has(id)) return;
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const presetIds = (p: Preset) => p.ids(actions).filter((id) => actions.some((a) => a.id === id) && !blocked.has(id));
  const applyPreset = (p: Preset) => {
    const wanted = p.ids(actions);
    const ids = presetIds(p);
    setSelected(new Set(ids));
    const missing = wanted.filter((id) => !ids.includes(id));
    setPresetNote(
      missing.length
        ? `${p.label}: left out ${missing
            .map((id) => {
              const a = actions.find((x) => x.id === id);
              return a ? `${a.label} (${blocked.get(id)})` : `${PLANNED.find((x) => x.id === id)?.label ?? id} (not built yet)`;
            })
            .join("; ")}.`
        : null
    );
  };
  const isPresetActive = (p: Preset) => {
    const ids = presetIds(p);
    return ids.length > 0 && ids.length === selected.size && ids.every((id) => selected.has(id));
  };

  const byCategory = CATEGORY_ORDER.map((cat) => ({
    cat,
    live: actions.filter((a) => a.category === cat),
    planned: PLANNED.filter((p) => p.category === cat && !actions.some((a) => a.id === p.id)),
  })).filter((g) => g.live.length || g.planned.length);

  const missing = [
    ...(!url.trim() ? ["enter a URL"] : []),
    ...(chosen.length === 0 ? ["choose at least one action"] : []),
    ...(!attested ? ["confirm you have permission"] : []),
  ];

  // After a failed start, move focus to the errors so screen readers read them.
  useEffect(() => {
    if (errors.length) errorRef.current?.focus();
  }, [errors]);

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
        authProfile: authProfile || null,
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
          <input
            id="url"
            type="url"
            inputMode="url"
            autoComplete="url"
            className="url-input wide"
            placeholder="https://example.com"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </div>
        <div className="field" style={{ marginTop: "var(--space-3)" }}>
          <label htmlFor="auth-profile">Log in with</label>
          <select id="auth-profile" value={authProfile} onChange={(e) => setAuthProfile(e.target.value)} aria-describedby="auth-profile-hint" style={{ maxWidth: 480 }}>
            <option value="">None (anonymous)</option>
            {(profiles ?? []).map((p) => (
              <option key={p.name} value={p.name}>
                {p.name} · {p.origins.map(hostOf).filter(Boolean).join(", ") || "no origins"}
              </option>
            ))}
            {authProfile && profiles && !profiles.some((p) => p.name === authProfile) && <option value={authProfile}>{authProfile} (not found)</option>}
          </select>
          <span id="auth-profile-hint" className="field-hint">
            {authWarning(authProfile, profiles, host) ??
              (profiles && profiles.length === 0 ? (
                <>
                  No saved login sessions. Import or record one in <a href="/settings#login-sessions">Settings</a>.
                </>
              ) : (
                "Every browser of the run uses this saved session (cookies and local storage)."
              ))}
          </span>
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>2. Actions</h2>
          <div className="preset-row" role="group" aria-label="Presets">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="chip"
                aria-pressed={isPresetActive(p)}
                title={p.description}
                onClick={() => applyPreset(p)}
                disabled={actions.length === 0}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <p className="empty-hint" aria-live="polite">
          {presetNote ?? PRESETS.find(isPresetActive)?.description ?? "Pick a preset or choose actions below. Prerequisites are added automatically."}
        </p>
        {byCategory.map(({ cat, live, planned }) => (
          <div className="action-group" key={cat}>
            <div className="action-group-title">{cat}</div>
            <div className="action-grid">
              {live.map((a) => {
                const blockedReason = blocked.get(a.id);
                const isLocked = locked.has(a.id) && !selected.has(a.id);
                const checked = effective.has(a.id) && !blockedReason;
                const requiredBy = chosen.filter((c) => c.dependsOn.includes(a.id)).map((c) => c.label);
                const after = (a.runsAfter ?? []).map((id) => actions.find((x) => x.id === id)?.label ?? id);
                const optKeys = Object.keys(a.defaultOptions ?? {});
                const optionsId = `options-${a.id}`;
                const noteId = `note-${a.id}`;
                return (
                  <div className={`action-card ${checked ? "on" : ""} ${blockedReason ? "planned unavailable" : ""}`} key={a.id}>
                    <label className="action-card-head">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isLocked || (!!blockedReason && !selected.has(a.id))}
                        onChange={() => toggle(a.id)}
                        aria-label={a.label}
                        aria-describedby={blockedReason || isLocked ? noteId : undefined}
                      />
                      <span className="action-label">{a.label}</span>
                      <span className={`risk risk-${a.risk}`}>{a.risk}</span>
                    </label>
                    <p className="action-desc">{a.description}</p>
                    {blockedReason && (
                      <p className="action-note" id={noteId}>
                        Unavailable: {blockedReason}
                      </p>
                    )}
                    {!blockedReason && isLocked && (
                      <p className="action-note" id={noteId}>
                        Required by {requiredBy.join(", ")}
                      </p>
                    )}
                    {after.length > 0 && <p className="action-note">Runs after {after.join(", ")} when selected</p>}
                    {optKeys.length > 0 && !blockedReason && (
                      <>
                        <button
                          type="button"
                          className="link-button"
                          aria-expanded={openOptions === a.id}
                          aria-controls={optionsId}
                          onClick={() => setOpenOptions(openOptions === a.id ? null : a.id)}
                        >
                          {openOptions === a.id ? "Hide options" : "Options"}
                        </button>
                        {openOptions === a.id && (
                          <div className="action-options" id={optionsId}>
                            {optKeys.map((k) =>
                              a.id === "idor" && k === "secondProfile" ? (
                                <SecondSessionSelect
                                  key={k}
                                  id={`opt-${a.id}-${k}`}
                                  value={options[a.id]?.[k] ?? a.defaultOptions[k]}
                                  profiles={profiles}
                                  authProfile={authProfile}
                                  onChange={(val) => setOptions((o) => ({ ...o, [a.id]: { ...o[a.id], [k]: val } }))}
                                />
                              ) : (
                              <OptionInput
                                key={k}
                                name={k}
                                value={options[a.id]?.[k] ?? a.defaultOptions[k]}
                                onChange={(val) => setOptions((o) => ({ ...o, [a.id]: { ...o[a.id], [k]: val } }))}
                              />
                              )
                            )}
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
        {blockedSelected.length > 0 && (
          <p className="action-note" role="status">
            Not included because they are unavailable: {blockedSelected.map((a) => a.label).join(", ")}.
          </p>
        )}
        <p className="empty-hint">
          The v1 explore → plan → generate flow is still available as the <a href="/classic">classic flow</a>.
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
          <>
            <label className="inline-check">
              <input type="checkbox" checked={allowSubmissions} onChange={(e) => setAllowSubmissions(e.target.checked)} />
              Allow form submissions on this site (production sites are read-only otherwise)
            </label>
            <p className="empty-hint">
              Actions that may submit forms: {chosen.filter((a) => a.risk === "interactive" || a.id === "injection").map((a) => a.label).join(", ")}. On hosts labelled
              production (the default, see <a href="/settings">Settings</a>) they fill forms but never submit them unless you allow it here.
            </p>
          </>
        )}
        {intrusive.length > 0 && (
          <div className="warning-box">
            <strong>Intrusive actions selected:</strong> {intrusive.map((a) => a.label).join(", ")}. These send test payloads or bursts of
            requests. What will be sent:
            <ul className="intrusive-plan" aria-label="What the intrusive actions will send" style={{ margin: "var(--space-1_5) 0", paddingLeft: "var(--space-4_5)" }}>
              {intrusivePlan.map((p) => (
                <li key={p.id}>
                  {p.text}
                  {p.warning && <strong> {p.warning}</strong>}
                </li>
              ))}
            </ul>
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
        <div className="error-box" role="alert" tabIndex={-1} ref={errorRef}>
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
          {authProfile ? ` · logged in as ${authProfile}` : ""}
        </span>
        {missing.length > 0 && (
          <span id="start-hint" className="field-hint">
            To start: {missing.join(" · ")}
          </span>
        )}
        <button
          className="primary"
          onClick={start}
          disabled={starting || missing.length > 0}
          aria-describedby={missing.length > 0 ? "start-hint" : undefined}
        >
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

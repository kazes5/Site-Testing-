"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { HostLabel } from "@/lib/runs/types";
import type { AppSettings } from "@/lib/safety/settings";
import { StateError, StateLoading, TableScroll } from "@/components/results";
import { LoginSessions } from "@/components/settings/LoginSessions";

interface Row {
  key: number;
  host: string;
  label: HostLabel;
}

const LABELS: { value: HostLabel; help: string }[] = [
  { value: "production", help: "interactive actions are read-only by default (forms are filled, never submitted)." },
  { value: "staging", help: "full interactive testing: forms may be submitted (dangerous actions are still skipped)." },
  { value: "demo", help: "full interactive testing, like staging." },
];

/** Accepts "Example.com", "https://example.com/path" or "example.com." and returns "example.com". */
function normalizeHost(raw: string): string {
  let h = raw.trim().toLowerCase();
  if (h.includes("://")) {
    try {
      h = new URL(h).hostname;
    } catch {
      /* keep as typed; the server validates */
    }
  }
  return h.replace(/\/.*$/, "").replace(/\.$/, "");
}

const terms = (text: string) =>
  text
    .split("\n")
    .map((t) => t.trim())
    .filter(Boolean);

export default function SettingsPage() {
  const nextKey = useRef(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [deny, setDeny] = useState("");
  const [allow, setAllow] = useState("");
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const apply = useCallback((s: AppSettings) => {
    setRows(Object.entries(s.hostLabels ?? {}).map(([host, label]) => ({ key: nextKey.current++, host, label })));
    setDeny((s.denylistExtra ?? []).join("\n"));
    setAllow((s.allowlistExtra ?? []).join("\n"));
    setDirty(false);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/settings", { cache: "no-store" });
      if (!res.ok) throw new Error(`the server answered ${res.status}`);
      apply(await res.json());
    } catch (err) {
      setLoadError(`Could not load settings: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoading(false);
    }
  }, [apply]);

  useEffect(() => {
    load();
  }, [load]);

  const edit = (fn: () => void) => {
    fn();
    setDirty(true);
    setSavedAt(null);
  };
  const updateRow = (key: number, patch: Partial<Row>) => edit(() => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r))));
  const addRow = () => edit(() => setRows((rs) => [...rs, { key: nextKey.current++, host: "", label: "staging" }]));
  const removeRow = (key: number) => edit(() => setRows((rs) => rs.filter((r) => r.key !== key)));

  function validate(): string[] {
    const out: string[] = [];
    const seen = new Map<string, number>();
    rows.forEach((r, i) => {
      const h = normalizeHost(r.host);
      if (!h) out.push(`Row ${i + 1}: enter a hostname, or remove the row.`);
      else if (!/^[a-z0-9.-]+(:\d+)?$/.test(h)) out.push(`Row ${i + 1}: “${r.host}” is not a hostname (e.g. staging.example.com).`);
      else if (seen.has(h)) out.push(`Row ${i + 1}: ${h} is already listed in row ${seen.get(h)! + 1}.`);
      else seen.set(h, i);
    });
    return out;
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSavedAt(null);
    const problems = validate();
    setErrors(problems);
    if (problems.length) return;
    const body: AppSettings = {
      hostLabels: Object.fromEntries(rows.map((r) => [normalizeHost(r.host), r.label])),
      denylistExtra: terms(deny),
      allowlistExtra: terms(allow),
    };
    setSaving(true);
    try {
      const res = await fetch("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrors(Array.isArray(data?.errors) && data.errors.length ? data.errors : [data?.error ?? `Could not save (the server answered ${res.status})`]);
        return;
      }
      apply(data as AppSettings);
      setSavedAt(new Date().toLocaleTimeString());
    } catch (err) {
      setErrors([`Request failed: ${err instanceof Error ? err.message : String(err)}`]);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="app-shell">
      <div className="masthead">
        <h1>Settings</h1>
        <span className="tag">host labels · dangerous-action terms · login sessions</span>
      </div>

      {loading ? (
        <StateLoading>Loading settings…</StateLoading>
      ) : loadError ? (
        <div>
          <StateError>{loadError}</StateError>
          <button type="button" className="secondary" onClick={load}>
            Try again
          </button>
        </div>
      ) : (
        <form className="settings-form" onSubmit={save} noValidate>
          <fieldset>
            <legend>Host labels</legend>
            <p className="empty-hint">Hosts not listed here are treated as production. A label decides how interactive actions behave:</p>
            <ul className="rx-label-help">
              {LABELS.map((l) => (
                <li key={l.value}>
                  <strong>{l.value}</strong> {l.help}
                </li>
              ))}
            </ul>
            {rows.length === 0 ? (
              <p className="empty-hint">No hosts labelled yet — every site is treated as production.</p>
            ) : (
              <TableScroll label="Host labels">
                <table className="settings-table">
                  <thead>
                    <tr>
                      <th scope="col">Host</th>
                      <th scope="col">Label</th>
                      <th scope="col">
                        <span className="rx-sr">Remove</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={r.key}>
                        <td>
                          <input
                            className="rx-input"
                            value={r.host}
                            placeholder="staging.example.com"
                            aria-label={`Host, row ${i + 1}`}
                            onChange={(e) => updateRow(r.key, { host: e.target.value })}
                            onBlur={(e) => e.target.value && updateRow(r.key, { host: normalizeHost(e.target.value) })}
                          />
                        </td>
                        <td>
                          <select
                            className="rx-input"
                            value={r.label}
                            aria-label={`Label for ${r.host || `row ${i + 1}`}`}
                            onChange={(e) => updateRow(r.key, { label: e.target.value as HostLabel })}
                          >
                            {LABELS.map((l) => (
                              <option key={l.value} value={l.value}>
                                {l.value}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="actions">
                          <button type="button" className="link-button danger" onClick={() => removeRow(r.key)} aria-label={`Remove ${r.host || `row ${i + 1}`}`}>
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            )}
            <div className="rx-settings-actions">
              <button type="button" className="secondary" onClick={addRow}>
                Add host
              </button>
            </div>
          </fieldset>

          <fieldset>
            <legend>Dangerous-action terms</legend>
            <p className="empty-hint">
              Buttons, links and forms whose label matches a denylist term are never clicked or submitted (on top of the built-in list: delete,
              sign out, pay…). Allowlist terms override the denylist, e.g. “remove filter”. One term per line, matched case-insensitively.
            </p>
            <div className="rx-two-col rx-terms">
              <label className="field">
                <span className="field-label">Extra denylist terms</span>
                <textarea className="rx-textarea" value={deny} onChange={(e) => edit(() => setDeny(e.target.value))} placeholder={"unsubscribe\nclose account"} />
              </label>
              <label className="field">
                <span className="field-label">Allowlist terms</span>
                <textarea className="rx-textarea" value={allow} onChange={(e) => edit(() => setAllow(e.target.value))} placeholder="remove filter" />
              </label>
            </div>
          </fieldset>

          {errors.length > 0 && (
            <div className="error-box" role="alert">
              <ul>
                {errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="form-actions">
            <button type="submit" className="primary" disabled={saving}>
              {saving ? "Saving…" : "Save settings"}
            </button>
            <span role="status">
              {savedAt ? <span className="saved">Saved at {savedAt}</span> : dirty ? <span className="empty-hint">Unsaved changes</span> : null}
            </span>
          </div>
        </form>
      )}

      <div style={{ marginTop: "var(--space-5)" }}>
        <LoginSessions />
      </div>
    </div>
  );
}

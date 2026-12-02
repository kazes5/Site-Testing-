"use client";

// Settings → Login sessions: saved auth profiles (Playwright storageState) that runs can log in
// with. Lists metadata only: cookie values never reach the browser from the server, and pasted
// or uploaded JSON is cleared from the form once it is imported.
import { useCallback, useEffect, useRef, useState } from "react";
import { AUTH_PROFILE_NAME, type AuthProfileMeta } from "@/lib/auth/types";
import { StateError, StateLoading, TableScroll } from "@/components/results";

type Parsed =
  | { ok: true; body: { storageState: unknown } | { cookies: unknown[] }; summary: string }
  | { ok: false; error: string };

/** Accepts a storageState ({ cookies, origins }) or a bare cookies array. Never echoes values. */
export function parseSessionJson(text: string): Parsed {
  if (!text.trim()) return { ok: false, error: "Paste a storageState or cookies JSON, or choose a file." };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: `That is not valid JSON (${err instanceof Error ? err.message : String(err)}).` };
  }
  const domains = (cookies: unknown[]) =>
    Array.from(new Set(cookies.map((c) => (c && typeof c === "object" ? String((c as { domain?: unknown }).domain ?? "") : "")).filter(Boolean)));
  if (Array.isArray(json)) {
    if (json.length === 0) return { ok: false, error: "The cookies list is empty." };
    const d = domains(json);
    return { ok: true, body: { cookies: json }, summary: `Cookies list: ${json.length} cookie${json.length === 1 ? "" : "s"}${d.length ? ` for ${d.join(", ")}` : ""}.` };
  }
  if (json && typeof json === "object") {
    const o = json as { cookies?: unknown; origins?: unknown };
    if (Array.isArray(o.cookies) || Array.isArray(o.origins)) {
      const cookies = Array.isArray(o.cookies) ? o.cookies : [];
      const origins = Array.isArray(o.origins) ? o.origins.length : 0;
      const d = domains(cookies);
      return {
        ok: true,
        body: { storageState: json },
        summary: `storageState: ${cookies.length} cookie${cookies.length === 1 ? "" : "s"}${d.length ? ` for ${d.join(", ")}` : ""}, local storage for ${origins} origin${origins === 1 ? "" : "s"}.`,
      };
    }
  }
  return { ok: false, error: "Expected a Playwright storageState ({ \"cookies\": [...], \"origins\": [...] }) or a list of cookies." };
}

function nameProblem(name: string): string | null {
  if (!name) return "Enter a name.";
  if (!AUTH_PROFILE_NAME.test(name)) return "Use 1–40 lower-case letters, digits and hyphens, starting with a letter or digit (e.g. staging-admin).";
  return null;
}

async function errorsOf(res: Response): Promise<string[]> {
  const data = await res.json().catch(() => ({}));
  if (Array.isArray(data?.errors) && data.errors.length) return data.errors.map(String);
  return [data?.error ?? `The server answered ${res.status}`];
}

function ErrorBox({ errors }: { errors: string[] }) {
  if (errors.length === 0) return null;
  return (
    <div className="error-box" role="alert">
      <ul>
        {errors.map((e) => (
          <li key={e}>{e}</li>
        ))}
      </ul>
    </div>
  );
}

function ImportForm({ taken, onDone }: { taken: Set<string>; onDone: (meta: AuthProfileMeta | null, message: string) => void }) {
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [checkUrl, setCheckUrl] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const source = file?.text ?? text;
  const preview = source.trim() ? parseSessionJson(source) : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const problems = [nameProblem(name), taken.has(name) ? `A session named “${name}” already exists; delete it first or pick another name.` : null].filter(Boolean) as string[];
    const parsed = parseSessionJson(source);
    if (!parsed.ok) problems.push(parsed.error);
    if (checkUrl && !/^https?:\/\//i.test(checkUrl)) problems.push("The check URL must start with http:// or https://.");
    setErrors(problems);
    if (problems.length || !parsed.ok) return;
    setBusy(true);
    try {
      const res = await fetch("/api/auth-profiles/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, ...parsed.body, ...(checkUrl ? { check: { url: checkUrl } } : {}) }),
      });
      if (!res.ok) {
        setErrors(await errorsOf(res));
        return;
      }
      const meta = (await res.json().catch(() => null)) as AuthProfileMeta | null;
      setName("");
      setText("");
      setFile(null);
      setCheckUrl("");
      if (fileRef.current) fileRef.current.value = "";
      onDone(meta, `Imported “${meta?.name ?? name}”${meta ? ` (${meta.cookieCount} cookie${meta.cookieCount === 1 ? "" : "s"})` : ""}.`);
    } catch (err) {
      setErrors([`Request failed: ${err instanceof Error ? err.message : String(err)}`]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate aria-labelledby="import-head">
      <h3 id="import-head">Import a session</h3>
      <label className="field">
        <span className="field-label">Name</span>
        <input value={name} onChange={(e) => setName(e.target.value.trim().toLowerCase())} placeholder="staging-admin" autoComplete="off" />
      </label>
      <label className="field">
        <span className="field-label">Paste storageState or cookies JSON</span>
        <textarea
          value={file ? "" : text}
          onChange={(e) => setText(e.target.value)}
          disabled={!!file}
          placeholder={file ? `Using ${file.name}` : '{ "cookies": [...], "origins": [...] }'}
          spellCheck={false}
          autoComplete="off"
          aria-describedby="import-preview"
        />
      </label>
      <label className="field">
        <span className="field-label">…or upload a .json file</span>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            setFile(f ? { name: f.name, text: await f.text() } : null);
          }}
        />
      </label>
      {file && (
        <button
          type="button"
          className="link-button"
          onClick={() => {
            setFile(null);
            if (fileRef.current) fileRef.current.value = "";
          }}
        >
          Remove {file.name}
        </button>
      )}
      <label className="field">
        <span className="field-label">Logged-in check URL (optional)</span>
        <input type="url" value={checkUrl} onChange={(e) => setCheckUrl(e.target.value)} placeholder="https://staging.example.com/account" />
      </label>
      <p id="import-preview" className="field-hint" aria-live="polite">
        {preview ? (preview.ok ? preview.summary : preview.error) : "Values are sent to the server only; they are never shown here again."}
      </p>
      <ErrorBox errors={errors} />
      <div>
        <button type="submit" className="primary" disabled={busy}>
          {busy ? "Importing…" : "Import session"}
        </button>
      </div>
    </form>
  );
}

function RecordForm({ taken, onDone }: { taken: Set<string>; onDone: (meta: AuthProfileMeta | null, message: string) => void }) {
  const [name, setName] = useState("");
  const [loginUrl, setLoginUrl] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const problems = [nameProblem(name), taken.has(name) ? `A session named “${name}” already exists.` : null].filter(Boolean) as string[];
    if (!/^https?:\/\/\S+$/i.test(loginUrl)) problems.push("Enter the login page URL, starting with http:// or https://.");
    setErrors(problems);
    if (problems.length) return;
    setBusy(true);
    try {
      const res = await fetch("/api/auth-profiles/record", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, loginUrl }) });
      if (!res.ok) {
        setErrors(await errorsOf(res));
        return;
      }
      const meta = (await res.json().catch(() => null)) as AuthProfileMeta | null;
      setName("");
      setLoginUrl("");
      onDone(meta, `Recorded “${meta?.name ?? name}”${meta ? ` (${meta.cookieCount} cookie${meta.cookieCount === 1 ? "" : "s"})` : ""}.`);
    } catch (err) {
      setErrors([`Request failed: ${err instanceof Error ? err.message : String(err)}`]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate aria-labelledby="record-head">
      <h3 id="record-head">Record a session</h3>
      <label className="field">
        <span className="field-label">Name</span>
        <input value={name} onChange={(e) => setName(e.target.value.trim().toLowerCase())} placeholder="shop-customer" autoComplete="off" />
      </label>
      <label className="field">
        <span className="field-label">Login page URL</span>
        <input type="url" value={loginUrl} onChange={(e) => setLoginUrl(e.target.value)} placeholder="https://staging.example.com/login" />
      </label>
      <p className="field-hint" id="record-note">
        A browser window opens on this computer. Log in, then close the window; the session is saved when it closes.
      </p>
      <ErrorBox errors={errors} />
      <div>
        <button type="submit" className="primary" disabled={busy} aria-describedby="record-note">
          {busy ? "Waiting for the window to close…" : "Open browser and record"}
        </button>
      </div>
      <p role="status" className="field-hint">
        {busy ? "Recording: log in in the browser window that opened, then close it." : ""}
      </p>
    </form>
  );
}

function dateText(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export function LoginSessions() {
  const [profiles, setProfiles] = useState<AuthProfileMeta[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch("/api/auth-profiles", { cache: "no-store" });
      if (!res.ok) throw new Error(`the server answered ${res.status}`);
      const data = await res.json();
      setProfiles(Array.isArray(data?.profiles) ? data.profiles : []);
    } catch (err) {
      setLoadError(`Could not load login sessions: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function remove(name: string) {
    if (!confirm(`Delete the login session “${name}”? Runs that use it will start logged out.`)) return;
    setDeleting(name);
    setDeleteError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/auth-profiles/${encodeURIComponent(name)}`, { method: "DELETE" });
      if (!res.ok) {
        setDeleteError(`Could not delete “${name}”: ${(await errorsOf(res)).join(" ")}`);
        return;
      }
      setProfiles((ps) => ps?.filter((p) => p.name !== name) ?? null);
      setMessage(`Deleted “${name}”.`);
    } catch (err) {
      setDeleteError(`Could not delete “${name}”: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setDeleting(null);
    }
  }

  const done = (_meta: AuthProfileMeta | null, msg: string) => {
    setMessage(msg);
    load();
  };
  const taken = new Set((profiles ?? []).map((p) => p.name));

  return (
    <div className="settings-form" id="login-sessions">
      <fieldset>
        <legend>Login sessions</legend>
        <p className="empty-hint">
          A saved login lets runs test pages behind a login: choose it under “Log in with” on New run. Only the names, sites and cookie counts are
          shown here; cookie values stay on the server.
        </p>
        {loadError ? (
          <div>
            <StateError>{loadError}</StateError>
            <button type="button" className="secondary" onClick={load}>
              Try again
            </button>
          </div>
        ) : profiles === null ? (
          <StateLoading>Loading login sessions…</StateLoading>
        ) : profiles.length === 0 ? (
          <p className="empty-hint">No login sessions yet. Import one or record one below.</p>
        ) : (
          <TableScroll label="Login sessions">
            <table className="settings-table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Sites</th>
                  <th scope="col" className="rx-num">
                    Cookies
                  </th>
                  <th scope="col">Created</th>
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {profiles.map((p) => (
                  <tr key={p.name}>
                    <th scope="row" className="mono">
                      {p.name}
                    </th>
                    <td>
                      <ul className="rx-origins mono break">
                        {p.origins.length ? p.origins.map((o) => <li key={o}>{o}</li>) : <li className="mono-dim">none</li>}
                      </ul>
                      {p.check && <div className="mono-dim break">check: {p.check.url}</div>}
                    </td>
                    <td className="mono rx-num">{p.cookieCount}</td>
                    <td>
                      {dateText(p.createdAt)} <span className="badge">{p.source}</span>
                    </td>
                    <td className="actions">
                      <button type="button" className="link-button danger" onClick={() => remove(p.name)} disabled={deleting === p.name} aria-label={`Delete login session ${p.name}`}>
                        {deleting === p.name ? "Deleting…" : "Delete"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
        {deleteError && <StateError>{deleteError}</StateError>}
        <p role="status" className="field-hint">
          {message ? <span className="saved">{message}</span> : null}
        </p>
        <div className="rx-session-forms">
          <ImportForm taken={taken} onDone={done} />
          <RecordForm taken={taken} onDone={done} />
        </div>
      </fieldset>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { ReportBranding } from "@/lib/report/types";
import { StateError, StateLoading } from "@/components/results";
import {
  EMPTY_DRAFT,
  FIELD_LABEL,
  LOGO_MAX_BYTES,
  TEXT_LIMITS,
  brandingFrom,
  draftFrom,
  formatKb,
  readLogo,
  serverErrors,
  validateText,
  type BrandingDraft,
  type BrandingErrors,
  type BrandingField,
} from "./branding";

interface Props {
  /** /api/runs/<id>/report/branding */
  url: string;
  /** Called after a successful save (the server regenerates the report on PUT). */
  onSaved: () => void;
  onClose: () => void;
}

const ORDER: BrandingField[] = ["clientName", "preparedBy", "intro", "logoDataUrl"];

/** GET bodies may be the branding itself, { branding }, or null when none is saved. */
function unwrap(body: unknown): ReportBranding | null {
  if (!body || typeof body !== "object") return null;
  if ("branding" in body) return ((body as { branding: ReportBranding | null }).branding ?? null) as ReportBranding | null;
  return body as ReportBranding;
}

/**
 * Per-report branding for the client edition's cover: client name, prepared by, intro and a
 * logo (PNG/JPEG, at most 200 kB, previewed before saving). GET/PUT
 * /api/runs/<id>/report/branding; the server regenerates the report on save.
 */
export function BrandingForm({ url, onSaved, onClose }: Props) {
  const uid = useId();
  const id = (f: string) => `${uid}-${f}`;
  const [load, setLoad] = useState<{ status: "loading" | "ready" | "error"; message?: string }>({ status: "loading" });
  const [draft, setDraft] = useState<BrandingDraft>(EMPTY_DRAFT);
  const [errors, setErrors] = useState<BrandingErrors>({});
  const [general, setGeneral] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [logoName, setLogoName] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const fetchBranding = useCallback(async () => {
    setLoad({ status: "loading" });
    try {
      const res = await fetch(url);
      if (res.status === 404) {
        // No branding saved yet (or none possible for this run): start empty.
        setDraft(EMPTY_DRAFT);
        setLoad({ status: "ready" });
        return;
      }
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error ?? `The server answered ${res.status}`);
      setDraft(draftFrom(unwrap(await res.json().catch(() => null))));
      setLoad({ status: "ready" });
    } catch (err) {
      setLoad({ status: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }, [url]);

  useEffect(() => {
    fetchBranding();
  }, [fetchBranding]);

  const setText = (field: "clientName" | "preparedBy" | "intro", value: string) => {
    const next = { ...draft, [field]: value };
    setDraft(next);
    setSaved(null);
    // Re-check text limits as the user types; keep any logo error.
    setErrors((e) => ({ ...validateText(next), ...(e.logoDataUrl ? { logoDataUrl: e.logoDataUrl } : {}) }));
  };

  const onLogo = async (file: File | undefined) => {
    setSaved(null);
    if (!file) return;
    const result = await readLogo(file);
    if ("error" in result) {
      setErrors((e) => ({ ...e, logoDataUrl: result.error }));
      return;
    }
    setErrors(({ logoDataUrl: _drop, ...rest }) => rest);
    setLogoName(file.name);
    setDraft((d) => ({ ...d, logoDataUrl: result.dataUrl }));
  };

  const removeLogo = () => {
    setDraft((d) => ({ ...d, logoDataUrl: null }));
    setErrors(({ logoDataUrl: _drop, ...rest }) => rest);
    setLogoName(null);
    setSaved(null);
    if (fileRef.current) {
      fileRef.current.value = "";
      fileRef.current.focus();
    }
  };

  const focusFirst = (errs: BrandingErrors) => {
    const first = ORDER.find((f) => errs[f]);
    if (first) document.getElementById(id(first))?.focus();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setGeneral([]);
    setSaved(null);
    const errs = { ...validateText(draft), ...(errors.logoDataUrl ? { logoDataUrl: errors.logoDataUrl } : {}) };
    setErrors(errs);
    if (Object.keys(errs).length) {
      focusFirst(errs);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(brandingFrom(draft)) });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const { fields, general: rest } = serverErrors(body);
        setErrors(fields);
        setGeneral(res.status === 400 ? rest.filter((m) => !Object.values(fields).includes(m)) : [`Could not save the branding: ${rest.join(" ") || `the server answered ${res.status}`}`]);
        if (Object.keys(fields).length) focusFirst(fields);
        return;
      }
      setLogoName(null);
      setSaved(`Branding saved at ${new Date().toLocaleTimeString()}; the report was regenerated.`);
      onSaved();
    } catch (err) {
      setGeneral([`Could not save the branding: ${err instanceof Error ? err.message : String(err)}`]);
    } finally {
      setSaving(false);
    }
  };

  if (load.status === "loading") return <StateLoading>Loading branding…</StateLoading>;
  if (load.status === "error")
    return (
      <StateError>
        <h3>Couldn&apos;t load the branding</h3>
        <p>
          {load.message}.{" "}
          <button type="button" className="link-button" onClick={fetchBranding}>
            Retry
          </button>
        </p>
      </StateError>
    );

  const describedBy = (f: BrandingField) => [id(`${f}-hint`), errors[f] ? id(`${f}-error`) : ""].filter(Boolean).join(" ");
  const textField = (f: "clientName" | "preparedBy", hint: string) => (
    <div className="field">
      <label htmlFor={id(f)}>{FIELD_LABEL[f]}</label>
      <input
        id={id(f)}
        type="text"
        value={draft[f]}
        onChange={(e) => setText(f, e.target.value)}
        aria-invalid={errors[f] ? true : undefined}
        aria-describedby={describedBy(f)}
        autoComplete="off"
      />
      <p className="field-hint" id={id(`${f}-hint`)}>
        {hint} {draft[f].trim().length} of {TEXT_LIMITS[f]} characters.
      </p>
      {errors[f] && (
        <p className="field-error" id={id(`${f}-error`)}>
          {errors[f]}
        </p>
      )}
    </div>
  );

  return (
    <form className="settings-form rp-branding" onSubmit={submit} noValidate>
      <fieldset>
        <legend>Client branding</legend>
        <p className="field-hint rp-branding-note">Shown on the cover of the client edition. Leave a field empty to leave it out.</p>
        {general.length > 0 && (
          <div className="error-box" role="alert">
            <ul>
              {general.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </div>
        )}
        {textField("clientName", "The company the report is for.")}
        {textField("preparedBy", "Your name or team.")}
        <div className="field">
          <label htmlFor={id("intro")}>{FIELD_LABEL.intro}</label>
          <textarea
            id={id("intro")}
            value={draft.intro}
            onChange={(e) => setText("intro", e.target.value)}
            aria-invalid={errors.intro ? true : undefined}
            aria-describedby={describedBy("intro")}
            rows={4}
          />
          <p className="field-hint" id={id("intro-hint")}>
            A short paragraph for the cover. {draft.intro.trim().length.toLocaleString("en")} of {TEXT_LIMITS.intro.toLocaleString("en")} characters.
          </p>
          {errors.intro && (
            <p className="field-error" id={id("intro-error")}>
              {errors.intro}
            </p>
          )}
        </div>
        <div className="field">
          <label htmlFor={id("logoDataUrl")}>{FIELD_LABEL.logoDataUrl}</label>
          <input
            ref={fileRef}
            id={id("logoDataUrl")}
            type="file"
            accept="image/png,image/jpeg"
            onChange={(e) => onLogo(e.target.files?.[0])}
            aria-invalid={errors.logoDataUrl ? true : undefined}
            aria-describedby={describedBy("logoDataUrl")}
          />
          <p className="field-hint" id={id("logoDataUrl-hint")}>
            PNG or JPEG, up to {formatKb(LOGO_MAX_BYTES)}. SVG isn&apos;t accepted.
          </p>
          {errors.logoDataUrl && (
            <p className="field-error" id={id("logoDataUrl-error")}>
              {errors.logoDataUrl}
            </p>
          )}
          {draft.logoDataUrl && (
            <figure className="rp-logo-preview">
              {/* eslint-disable-next-line @next/next/no-img-element -- a data URL preview */}
              <img src={draft.logoDataUrl} alt={`Logo preview${logoName ? `: ${logoName}` : ""}`} />
              <figcaption>
                <span className="mono-dim">{logoName ? `${logoName} (not saved yet)` : "Saved logo"}</span>
                <button type="button" className="link-button danger" onClick={removeLogo}>
                  Remove logo
                </button>
              </figcaption>
            </figure>
          )}
        </div>
      </fieldset>
      <div className="form-actions">
        <button type="submit" className="primary" disabled={saving}>
          {saving ? "Saving…" : "Save branding"}
        </button>
        <button type="button" className="secondary" onClick={onClose}>
          Close
        </button>
        <span role="status">{saved && <span className="saved">{saved}</span>}</span>
      </div>
    </form>
  );
}

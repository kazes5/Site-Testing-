// Case generation for the `form-validation` action: valid dummy values per field, and the
// invalid cases (empty submit, required blank, bad format, length and range boundaries)
// derived from each field's constraints as recorded by `extract`. Pure functions, no browser.

import type { FormCaseKind } from "../actions/results";
import type { FieldRecord, FormRecord } from "../extract/types";
import { isSensitiveKey, REDACTED } from "../safety/redact";

/** Marker values understood by the runner. */
export const BLANK = "";
export const CHECKED = "__checked__";
export const FIRST_OPTION = "__first_option__"; // first <option> with a non-empty value

export type FieldKind = "text" | "checkbox" | "radio" | "select";

const TEXT_TYPES = new Set([
  "text", "email", "password", "search", "tel", "url", "number", "range", "date", "datetime-local",
  "month", "week", "time", "color", "textarea",
]);

/**
 * Text of exactly `n` characters for length cases: a short per-field code ("qa3f9z" repeated)
 * instead of "aaaa…". The code never occurs naturally (unlike the field's own name or
 * "aaaa", which matches inside other values), so a check that a password value never leaks
 * outside the runnable tests can't be fooled by a coincidental match.
 */
export function lengthFiller(f: { name: string | null; label: string | null; id: string | null }, n: number): string {
  const key = f.name || f.id || f.label || "field";
  let h = 2166136261;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  const base = "qa" + h.toString(36).slice(0, 4);
  return base.repeat(Math.ceil(n / base.length) + 1).slice(0, n);
}

export function fieldKind(f: FieldRecord): FieldKind | null {
  if (f.tag === "select") return "select";
  if (f.tag === "textarea") return "text";
  if (f.type === "checkbox") return "checkbox";
  if (f.type === "radio") return "radio";
  if (TEXT_TYPES.has(f.type)) return "text";
  return null; // file, hidden, image, button… are never touched
}

/** Fields the runner fills: visible, enabled, of a supported type; one entry per radio group. */
export function fillableFields(form: FormRecord): FieldRecord[] {
  const seenRadio = new Set<string>();
  return form.fields.filter((f) => {
    if (!f.visible || f.disabled || !fieldKind(f)) return false;
    if (f.type === "radio") {
      const key = f.name ?? f.locator;
      if (seenRadio.has(key)) return false;
      seenRadio.add(key);
    }
    return true;
  });
}

export function fieldName(f: FieldRecord): string {
  return f.label ?? f.name ?? f.id ?? f.locator;
}

/** Password fields and anything whose name looks secret are never recorded in clear text. */
export function isSecretField(f: FieldRecord): boolean {
  return f.type === "password" || isSensitiveKey(f.name ?? "") || isSensitiveKey(f.id ?? "") || f.constraints.autocomplete?.includes("password") === true;
}

export function displayValue(f: FieldRecord, value: string): string {
  if (value === CHECKED) return "checked";
  if (value === FIRST_OPTION) return "first option";
  return isSecretField(f) && value !== BLANK ? REDACTED : value;
}

function compilePattern(pattern: string): RegExp | null {
  for (const flags of ["v", "u", ""]) {
    try {
      return new RegExp(`^(?:${pattern})$`, flags);
    } catch {
      /* try the next flag set */
    }
  }
  return null;
}

const PATTERN_CANDIDATES = [
  "12345", "123456", "1234", "123", "12", "1", "1234567", "12345678", "0123456789", "12345-6789",
  "abcde", "abc", "ABC", "Abc", "a", "A", "test", "Test", "QA Tester", "qa_tester", "A1B2C3", "AB12 3CD", "AB123",
  "abc123", "ABC123", "a1", "Test123", "+15555550123", "555-555-0123", "(555) 555-0123", "2000-01-15", "12:00",
  "https://example.com/", "qa@example.com", "#336699",
];
const PATTERN_BAD_CANDIDATES = ["!!", "abc", "0", "zz zz", "-", "1", "~~~~~~~~"];

function lengthOk(f: FieldRecord, v: string): boolean {
  const { minLength, maxLength } = f.constraints;
  if (minLength !== undefined && v.length < minLength) return false;
  if (maxLength !== undefined && maxLength >= 0 && v.length > maxLength) return false;
  return true;
}

function fitLength(f: FieldRecord, v: string): string {
  const { minLength, maxLength } = f.constraints;
  let out = v;
  if (minLength !== undefined && out.length < minLength) out = out + "a".repeat(minLength - out.length);
  if (maxLength !== undefined && maxLength >= 0 && out.length > maxLength) out = out.slice(0, maxLength);
  return out;
}

function hint(f: FieldRecord): string {
  return [f.name, f.id, f.label, f.constraints.autocomplete].filter(Boolean).join(" ").toLowerCase();
}

function addDays(iso: string, days: number): string | null {
  const d = new Date(`${iso}T00:00:00Z`);
  if (isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function numberValid(f: FieldRecord): string {
  const { min, max } = f.constraints;
  if (min !== undefined && min !== "" && !isNaN(Number(min))) return min;
  if (max !== undefined && max !== "" && !isNaN(Number(max))) return String(Math.min(Number(max), Math.max(0, Math.floor(Number(max)))));
  return /age/.test(hint(f)) ? "30" : "42";
}

/** A value the field should accept, or null when we can't produce one (e.g. an unusual pattern). */
export function validValue(f: FieldRecord, runId: string): string | null {
  const kind = fieldKind(f);
  if (kind === "checkbox" || kind === "radio") return CHECKED;
  if (kind === "select") return FIRST_OPTION;
  const h = hint(f);
  const tag = runId.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(-24) || "run";
  let v: string;
  switch (f.type) {
    case "email":
      v = `qa+${tag}@example.com`;
      if (f.constraints.maxLength !== undefined && v.length > f.constraints.maxLength) v = "qa@example.com";
      break;
    case "password":
      v = "Qa-Test-Passw0rd!";
      break;
    case "number":
    case "range":
      return numberValid(f);
    case "date":
      return f.constraints.min ?? f.constraints.max ?? "2000-01-15";
    case "datetime-local":
      return "2000-01-15T12:00";
    case "month":
      return "2000-01";
    case "week":
      return "2000-W03";
    case "time":
      return "12:00";
    case "color":
      return "#336699";
    case "tel":
      v = "+15555550123";
      break;
    case "url":
      v = "https://example.com/";
      break;
    case "search":
      v = "test";
      break;
    default:
      if (/e-?mail/.test(h)) v = `qa+${tag}@example.com`;
      else if (/zip|postal|postcode/.test(h)) v = "12345";
      else if (/phone|mobile|\btel\b/.test(h)) v = "+15555550123";
      else if (/user ?name|login|handle|nick/.test(h)) v = "qa_tester";
      else if (/\bage\b/.test(h)) v = "30";
      else if (/city|town/.test(h)) v = "Springfield";
      else if (/address|street/.test(h)) v = "1 Test Street";
      else if (/company|organi[sz]ation/.test(h)) v = "Example Inc";
      else if (/name/.test(h)) v = "QA Tester";
      else if (/url|website/.test(h)) v = "https://example.com/";
      else v = f.tag === "textarea" ? "QA test message" : "QA test";
  }
  v = fitLength(f, v);
  const pattern = f.constraints.pattern ? compilePattern(f.constraints.pattern) : null;
  if (pattern && !pattern.test(v)) {
    const found = PATTERN_CANDIDATES.find((c) => pattern.test(c) && lengthOk(f, c));
    return found ?? null;
  }
  return v;
}

export interface PlannedCase {
  kind: FormCaseKind;
  target?: FieldRecord; // the field the case is about (empty-submit: the first required field)
  overrides: Map<FieldRecord, string>; // field → value; every other field gets its valid value
  allBlank?: boolean; // empty-submit: nothing is filled
  expected: string;
  checkTruncation?: number; // too-long: pass when the browser keeps at most this many characters
}

function badFormat(f: FieldRecord): { value: string; why: string } | null {
  if (fieldKind(f) !== "text") return null;
  switch (f.type) {
    case "email":
      return { value: "not-an-email", why: "an invalid email address" };
    case "url":
      return { value: "not a url", why: "an invalid URL" };
    case "number": {
      // Browsers refuse non-numeric typing, so the format check is a step mismatch (18.5 where whole numbers are expected).
      const step = f.constraints.step;
      if (step === "any") return null;
      const s = step && !isNaN(Number(step)) && Number(step) > 0 ? Number(step) : 1;
      const base = f.constraints.min !== undefined && !isNaN(Number(f.constraints.min)) ? Number(f.constraints.min) : 0;
      const v = base + s / 2;
      if (f.constraints.max !== undefined && !isNaN(Number(f.constraints.max)) && v > Number(f.constraints.max)) return null;
      return { value: String(v), why: `a number that does not match step ${s}` };
    }
  }
  if (f.constraints.pattern) {
    const re = compilePattern(f.constraints.pattern);
    if (!re) return null;
    const bad = PATTERN_BAD_CANDIDATES.find((c) => !re.test(c) && lengthOk(f, c));
    return bad ? { value: bad, why: `a value that does not match the pattern ${f.constraints.pattern}` } : null;
  }
  return null; // tel/date/text without a pattern have no format the browser can check
}

/**
 * Every invalid case for a form, in priority order, capped at maxCases. `unknownRequired`
 * lists required fields we can't fill validly: then only the empty submit is meaningful.
 */
export function planCases(form: FormRecord, runId: string, maxCases: number): { cases: PlannedCase[]; note?: string } {
  const fields = fillableFields(form);
  const required = fields.filter((f) => f.required);
  const unknownRequired = required.filter((f) => validValue(f, runId) === null);
  const cases: PlannedCase[] = [];

  if (required.length) {
    cases.push({ kind: "empty-submit", target: required[0], overrides: new Map(), allBlank: true, expected: "Submitting the empty form shows a validation error and sends nothing" });
  }
  if (unknownRequired.length) {
    return {
      cases: cases.slice(0, maxCases),
      note: `No valid test value for ${unknownRequired.map(fieldName).join(", ")}; only the empty submit was tried`,
    };
  }
  if (required.length > 1 || fields.length > 1) {
    for (const f of required) {
      if (fieldKind(f) === "radio") continue;
      cases.push({ kind: "required-blank", target: f, overrides: new Map([[f, BLANK]]), expected: `Leaving "${fieldName(f)}" blank shows a validation error` });
    }
  }
  for (const f of fields) {
    const bad = badFormat(f);
    if (bad) cases.push({ kind: "bad-format", target: f, overrides: new Map([[f, bad.value]]), expected: `Entering ${bad.why} in "${fieldName(f)}" shows a validation error` });
  }
  for (const f of fields) {
    if (fieldKind(f) !== "text" || ["number", "range", "date", "color"].includes(f.type)) continue;
    const min = f.constraints.minLength;
    if (min !== undefined && min > 1) {
      cases.push({ kind: "too-short", target: f, overrides: new Map([[f, lengthFiller(f, min - 1)]]), expected: `${min - 1} character(s) in "${fieldName(f)}" (minlength ${min}) shows a validation error` });
    }
  }
  for (const f of fields) {
    if (fieldKind(f) !== "text" || ["number", "range", "date", "color"].includes(f.type)) continue;
    const max = f.constraints.maxLength;
    if (max !== undefined && max >= 0 && max < 5000) {
      cases.push({ kind: "too-long", target: f, overrides: new Map([[f, lengthFiller(f, max + 1)]]), expected: `"${fieldName(f)}" accepts at most ${max} character(s)`, checkTruncation: max });
    }
  }
  for (const f of fields) {
    const { min, max } = f.constraints;
    if (f.type === "number" || f.type === "range") {
      if (min !== undefined && !isNaN(Number(min))) cases.push({ kind: "below-min", target: f, overrides: new Map([[f, String(Number(min) - 1)]]), expected: `${Number(min) - 1} in "${fieldName(f)}" (min ${min}) shows a validation error` });
    } else if (f.type === "date" && min) {
      const v = addDays(min, -1);
      if (v) cases.push({ kind: "below-min", target: f, overrides: new Map([[f, v]]), expected: `${v} in "${fieldName(f)}" (min ${min}) shows a validation error` });
    }
    if (f.type === "number" || f.type === "range") {
      if (max !== undefined && !isNaN(Number(max))) cases.push({ kind: "above-max", target: f, overrides: new Map([[f, String(Number(max) + 1)]]), expected: `${Number(max) + 1} in "${fieldName(f)}" (max ${max}) shows a validation error` });
    } else if (f.type === "date" && max) {
      const v = addDays(max, 1);
      if (v) cases.push({ kind: "above-max", target: f, overrides: new Map([[f, v]]), expected: `${v} in "${fieldName(f)}" (max ${max}) shows a validation error` });
    }
  }
  // range inputs clamp typed values, so their min/max can't be exceeded by a user
  const filtered = cases.filter((c) => !(c.target?.type === "range" && (c.kind === "below-min" || c.kind === "above-max" || c.kind === "bad-format")));
  return { cases: filtered.slice(0, maxCases) };
}

/** The value each fillable field gets in a case (BLANK = cleared / unchecked / default option). */
export function caseValues(form: FormRecord, c: PlannedCase, runId: string): Map<FieldRecord, string> {
  const out = new Map<FieldRecord, string>();
  for (const f of fillableFields(form)) {
    if (c.allBlank) out.set(f, BLANK);
    else if (c.overrides.has(f)) out.set(f, c.overrides.get(f)!);
    else {
      const v = validValue(f, runId);
      // Optional fields we can't fill validly stay blank (blank passes every constraint but required).
      out.set(f, v ?? BLANK);
    }
  }
  return out;
}

/** Valid submit values; optional checkboxes/radios/selects are left alone. */
export function validCase(form: FormRecord): PlannedCase {
  const overrides = new Map<FieldRecord, string>();
  for (const f of fillableFields(form)) {
    const k = fieldKind(f);
    if (!f.required && (k === "checkbox" || k === "radio")) overrides.set(f, BLANK);
  }
  return { kind: "valid-submit", overrides, expected: "Submitting valid data is accepted" };
}

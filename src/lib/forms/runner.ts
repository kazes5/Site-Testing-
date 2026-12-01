// Browser side of the `form-validation` action: fill a form for one case, submit it and
// classify what happened (error shown / request blocked by the guard / navigated / nothing).

import type { Locator, Page } from "playwright";
import type { FormCaseOutcome } from "../actions/results";
import type { FieldRecord, FormRecord } from "../extract/types";
import type { RequestGuard } from "../safety/requestGuard";
import { BLANK, CHECKED, FIRST_OPTION, fieldKind } from "./cases";

export interface FilledField {
  field: FieldRecord;
  locator: string; // full selector for the step format: "<form> >> <field>"
  op: "fill" | "check" | "select" | "none";
  value: string; // as typed (fill) or option label (select); "" for none/check
}

export function scopedLocator(form: FormRecord, sub: string): string {
  return `${form.locator} >> ${sub}`;
}

function fieldLocator(page: Page, form: FormRecord, f: FieldRecord): Locator {
  return page.locator(form.locator).first().locator(f.locator).first();
}

/** Fills every field with its case value. Returns what was done, for the generated test. */
export async function fillFields(page: Page, form: FormRecord, values: Map<FieldRecord, string>): Promise<FilledField[]> {
  const done: FilledField[] = [];
  for (const [f, value] of values) {
    const loc = fieldLocator(page, form, f);
    const locator = scopedLocator(form, f.type === "radio" ? `${f.locator} >> nth=0` : f.locator);
    const kind = fieldKind(f);
    if (kind === "checkbox" || kind === "radio") {
      if (value === CHECKED) {
        await loc.check({ timeout: 3000 });
        done.push({ field: f, locator, op: "check", value: "" });
      } else {
        if (kind === "checkbox") await loc.uncheck({ timeout: 3000 }).catch(() => undefined);
        done.push({ field: f, locator, op: "none", value: "" });
      }
      continue;
    }
    if (kind === "select") {
      if (value === FIRST_OPTION) {
        const label = await loc.evaluate((el) => {
          const s = el as HTMLSelectElement;
          const opt = Array.from(s.options).find((o) => o.value !== "" && !o.disabled);
          return opt ? (opt.label || opt.text).trim() : null;
        });
        if (label) {
          await loc.selectOption({ label }, { timeout: 3000 });
          done.push({ field: f, locator, op: "select", value: label });
        } else done.push({ field: f, locator, op: "none", value: "" });
      } else {
        const label = await loc.evaluate((el) => {
          const s = el as HTMLSelectElement;
          const opt = Array.from(s.options).find((o) => o.value === "");
          return opt ? (opt.label || opt.text).trim() : null;
        });
        if (label !== null) {
          await loc.selectOption({ label }, { timeout: 3000 });
          done.push({ field: f, locator, op: "select", value: label });
        } else done.push({ field: f, locator, op: "none", value: "" });
      }
      continue;
    }
    await loc.fill(value === BLANK ? "" : value, { timeout: 3000 });
    done.push({ field: f, locator, op: "fill", value: value === BLANK ? "" : value });
  }
  return done;
}

export async function valueLength(page: Page, form: FormRecord, f: FieldRecord): Promise<number> {
  return (await fieldLocator(page, form, f).inputValue({ timeout: 3000 })).length;
}

interface ErrorSignals {
  nativeInvalid: string[]; // names of controls the browser considers invalid (only when the form validates natively)
  targetNativeInvalid: boolean;
  ariaInvalid: string[];
  targetAriaInvalid: boolean;
  messages: string[]; // visible alert / error texts
}

/** Reads the validation state of the form (and page-level alerts). Never reads field values. */
async function readSignals(page: Page, form: FormRecord, target: FieldRecord | undefined): Promise<ErrorSignals | null> {
  const formLoc = page.locator(form.locator).first();
  if ((await formLoc.count()) === 0) return null;
  const targetSel = target?.locator ?? null;
  return formLoc.evaluate((formEl, targetSel: string | null) => {
    const f = formEl as HTMLFormElement;
    const visible = (el: Element) => {
      const r = (el as HTMLElement).getBoundingClientRect();
      const s = getComputedStyle(el as HTMLElement);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
    };
    const nameOf = (el: Element) => el.getAttribute("name") || el.id || el.tagName.toLowerCase();
    let targetEl: Element | null = null;
    if (targetSel) {
      try {
        targetEl = f.querySelector(targetSel) ?? document.querySelector(targetSel);
      } catch {
        targetEl = null;
      }
    }
    const controls = Array.from(f.elements).filter((e) => "validity" in e && (e as HTMLInputElement).willValidate) as HTMLInputElement[];
    const nativeInvalid = f.noValidate ? [] : controls.filter((c) => !c.validity.valid).map(nameOf);
    const targetNativeInvalid = !f.noValidate && !!targetEl && "validity" in targetEl && !(targetEl as HTMLInputElement).validity.valid;
    const ariaEls = Array.from(f.querySelectorAll('[aria-invalid="true"]'));
    const ariaInvalid = ariaEls.map(nameOf);
    const targetAriaInvalid = !!targetEl && targetEl.getAttribute("aria-invalid") === "true";
    const texts = new Set<string>();
    const consider = (el: Element) => {
      if (!visible(el)) return;
      const t = ((el as HTMLElement).innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
      if (t) texts.add(t.slice(0, 160));
    };
    document.querySelectorAll('[role=alert], [aria-live=assertive], [aria-live=polite]').forEach(consider);
    f.querySelectorAll('.error, .errors, .invalid-feedback, .field-error, .form-error, .error-message, [class*="error"], [class*="invalid"]').forEach(consider);
    return { nativeInvalid, targetNativeInvalid, ariaInvalid, targetAriaInvalid, messages: Array.from(texts) };
  }, targetSel);
}

function sameDocument(a: string, b: string): boolean {
  const strip = (u: string) => u.split("#")[0];
  return strip(a) === strip(b);
}

export interface SubmitResult {
  outcome: FormCaseOutcome;
  note?: string;
  navigated: boolean;
  blockedRequest: boolean;
  errorShown: boolean;
}

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Clicks the submit control and classifies the result. Invalid cases are NOT wrapped in
 * allowSubmissions(): if the site's validation is missing, the request guard aborts the
 * submission even in full mode, so invalid data never reaches the server.
 */
export async function submitAndClassify(
  page: Page,
  form: FormRecord,
  guard: RequestGuard,
  opts: { target?: FieldRecord; approved: boolean }
): Promise<SubmitResult> {
  const before = await readSignals(page, form, opts.target);
  const beforeMessages = new Set(before?.messages ?? []);
  const urlBefore = page.url();
  const blockedBefore = guard.blocked.length;
  const allowedBefore = guard.allowedMutations.length;

  const formLoc = page.locator(form.locator).first();
  let submit = formLoc.locator(form.submit!.locator).first();
  if ((await submit.count()) === 0) submit = page.locator(form.submit!.locator).first();

  const click = async () => {
    await submit.click({ timeout: 5000 });
    await page.waitForTimeout(600);
    await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => undefined);
  };
  if (opts.approved) await guard.allowSubmissions(click);
  else await click();
  await page.waitForTimeout(150);

  const blocked = guard.blocked.slice(blockedBefore).filter((b) => !SAFE.has(b.method.toUpperCase()));
  const sent = guard.allowedMutations.length - allowedBefore;
  const navigated = !sameDocument(urlBefore, page.url());

  if (opts.approved) {
    if (sent > 0 || navigated) return { outcome: "accepted", navigated, blockedRequest: false, errorShown: false, note: sent ? `${sent} request(s) sent` : "navigated" };
    if (blocked.length) return { outcome: "blocked-request", navigated, blockedRequest: true, errorShown: false, note: blocked[0].reason };
  } else if (blocked.length) {
    return {
      outcome: "blocked-request",
      navigated,
      blockedRequest: true,
      errorShown: false,
      note: `The browser submitted the form (${blocked[0].method} ${blocked[0].url}); the request guard aborted it`,
    };
  }
  if (navigated) return { outcome: "navigated", navigated, blockedRequest: false, errorShown: false, note: `navigated to ${page.url()}` };

  const after = await readSignals(page, form, opts.target);
  if (!after) return { outcome: "no-error", navigated, blockedRequest: false, errorShown: false, note: "the form disappeared after submit" };
  const newMessages = after.messages.filter((m) => !beforeMessages.has(m));
  // With a target field, native validity must be about that field (another field failing on
  // our dummy value must not count); aria-invalid and new visible messages can't be
  // attributed reliably, so they count for any field.
  const errorShown = opts.target
    ? after.targetNativeInvalid || after.targetAriaInvalid || after.ariaInvalid.length > 0 || newMessages.length > 0
    : after.nativeInvalid.length > 0 || after.ariaInvalid.length > 0 || newMessages.length > 0;
  if (errorShown) {
    const how = after.targetNativeInvalid
      ? "native validation"
      : after.targetAriaInvalid
      ? 'aria-invalid="true"'
      : newMessages.length
      ? `message "${newMessages[0]}"`
      : "invalid state";
    return { outcome: "error-shown", navigated, blockedRequest: false, errorShown: true, note: how };
  }
  return { outcome: "no-error", navigated, blockedRequest: false, errorShown: false, note: "no validation error was shown and nothing was submitted" };
}

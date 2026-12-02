import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { BrowserContext } from "playwright";
import { authContextOptions, prepareContext } from "../../browserContext";
import { dismissCookieBanner } from "../../cookieBanner";
import type { ExtractData, FieldRecord, FormRecord } from "../../extract/types";
import { caseValues, displayValue, fieldName, fillableFields, isSecretField, PlannedCase, planCases, validCase } from "../../forms/cases";
import { FilledField, fillFields, scopedLocator, submitAndClassify, valueLength } from "../../forms/runner";
import { redactUrl, REDACTED } from "../../safety/redact";
import { GUARDED_CONTEXT_OPTIONS, RequestGuard } from "../../safety/requestGuard";
import type { GeneratedTest, Step, StepResult, TestRecord } from "../../steps/types";
import type { Sitemap } from "../../types";
import type { FormCase, FormCaseKind, FormValidationData, FormValidationForm } from "../results";
import type { ActionContext, ActionDefinition, Severity } from "../types";

export interface FormValidationOptions {
  maxForms: number;
  maxCasesPerForm: number;
  validSubmit: boolean; // also submit valid data (only in full interactive mode)
}

const RULES: Record<string, { rule: string; severity: Severity; what: string; fix: string }> = {
  required: {
    rule: "form-validation:required-not-enforced",
    severity: "serious",
    what: "Required fields can be left blank",
    fix: 'Mark the fields with the "required" attribute (and keep the form validating natively), or validate them in JavaScript before submitting and show an error next to each field. Validate on the server as well.',
  },
  format: {
    rule: "form-validation:format-not-enforced",
    severity: "moderate",
    what: "Badly formatted values are accepted",
    fix: 'Use the matching input type (email, url, number) or a "pattern" attribute, or validate the format in JavaScript and show an error; validate on the server as well.',
  },
  length: {
    rule: "form-validation:length-not-enforced",
    severity: "minor",
    what: "Length limits are not enforced",
    fix: 'Add "minlength"/"maxlength" attributes (or equivalent JavaScript validation with a visible error), and enforce the same limits on the server.',
  },
  range: {
    rule: "form-validation:range-not-enforced",
    severity: "minor",
    what: "Out-of-range values are accepted",
    fix: 'Add "min"/"max" attributes to the field (or equivalent JavaScript validation with a visible error), and enforce the range on the server.',
  },
};

function ruleFor(kind: FormCaseKind): keyof typeof RULES | null {
  if (kind === "empty-submit" || kind === "required-blank") return "required";
  if (kind === "bad-format") return "format";
  if (kind === "too-short" || kind === "too-long") return "length";
  if (kind === "below-min" || kind === "above-max") return "range";
  return null;
}

function hash(...parts: string[]): string {
  return crypto.createHash("sha1").update(parts.join("|")).digest("hex").slice(0, 12);
}

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
}

function stepTitle(s: Step, secret: Set<string>): string {
  switch (s.op) {
    case "goto":
      return `Open ${redactUrl(s.url)}`;
    case "fill":
      return `Fill ${s.locator} with ${secret.has(s.locator) && s.value ? REDACTED : JSON.stringify(s.value)}`;
    case "check":
      return `Check ${s.locator}`;
    case "select":
      return `Select "${s.value}" in ${s.locator}`;
    case "submit":
      return `Submit with ${s.locator}`;
    case "expectInvalid":
      return `Expect ${s.locator} to be marked invalid`;
    case "expectNoNavigation":
      return "Expect the page not to navigate";
    case "expectNoRequest":
      return `Expect no ${s.method} request to ${s.urlPattern}`;
    default:
      return s.op;
  }
}

interface Unit {
  pageId: string;
  url: string;
  form: FormRecord;
}

/** Forms to test: unique by method + action + field names (a footer newsletter form on every page counts once). */
function collectForms(extract: ExtractData, maxForms: number): { units: Unit[]; dropped: number } {
  const seen = new Set<string>();
  const units: Unit[] = [];
  for (const [pageId, page] of Object.entries(extract.pages)) {
    for (const form of page.forms) {
      const key = `${form.method}|${pathOf(form.action)}|${form.fields.map((f) => f.name ?? f.locator).join(",")}`;
      if (seen.has(key)) continue;
      seen.add(key);
      units.push({ pageId, url: page.url, form });
    }
  }
  return { units: units.slice(0, maxForms), dropped: Math.max(0, units.length - maxForms) };
}

function origins(ctx: ActionContext): string[] {
  const out = [new URL(ctx.url).origin];
  const file = path.join(ctx.runDir, "sitemap.json");
  if (fs.existsSync(file)) {
    try {
      const sm = JSON.parse(fs.readFileSync(file, "utf-8")) as Sitemap;
      if (sm.origin) out.push(new URL(sm.origin).origin);
    } catch {
      /* seed origin only */
    }
  }
  return Array.from(new Set(out));
}

export const formValidationAction: ActionDefinition<FormValidationOptions, FormValidationData> = {
  id: "form-validation",
  label: "Form validation",
  description:
    "For each form: empty submit, each required field left blank, wrong formats, too short/too long and out-of-range values. Checks that an error is shown and that nothing is submitted. On production hosts it runs read-only: the request guard aborts any submission that gets through. Dangerous forms (delete, pay, sign out…) are skipped.",
  category: "Functional",
  kind: "site",
  risk: "interactive",
  dependsOn: ["extract"],
  defaultOptions: { maxForms: 20, maxCasesPerForm: 12, validSubmit: false },
  parseOptions(raw) {
    const o = { ...this.defaultOptions, ...((raw as object) ?? {}) } as FormValidationOptions;
    if (!Number.isInteger(o.maxForms) || o.maxForms < 1 || o.maxForms > 200) throw new Error("maxForms must be 1–200");
    if (!Number.isInteger(o.maxCasesPerForm) || o.maxCasesPerForm < 1 || o.maxCasesPerForm > 50) throw new Error("maxCasesPerForm must be 1–50");
    if (typeof o.validSubmit !== "boolean") throw new Error("validSubmit must be true or false");
    return o;
  },

  async run(ctx, opts) {
    const extract = ctx.artifact<ExtractData>("extract");
    if (!extract) throw new Error("extract results not found: the extract action must run first");
    const mode = ctx.safety.interactiveMode;
    const doValidSubmit = mode === "full" && opts.validSubmit;
    if (opts.validSubmit && mode !== "full") {
      ctx.log("info", "Valid submits are disabled in read-only mode (production host without the form-submissions opt-in)");
    }

    const { units, dropped } = collectForms(extract, opts.maxForms);
    if (dropped) ctx.log("warn", `${dropped} more form(s) not tested (option maxForms = ${opts.maxForms})`);

    // Plan everything first so progress has a total.
    const plans = units.map((u) => {
      const result: FormValidationForm = { pageId: u.pageId, url: redactUrl(u.url), formId: u.form.id, action: redactUrl(u.form.action), method: u.form.method, cases: [] };
      if (!u.form.submit) return { u, result, cases: [] as PlannedCase[], skip: "the form has no submit control" };
      if (u.form.method === "DIALOG") return { u, result, cases: [], skip: 'method="dialog" forms only close a dialog' };
      // The dangerous-action guard is checked before anything on the form is touched.
      const verdict = ctx.guard.check({ label: u.form.submit.label, formAction: u.form.action, locator: u.form.submit.locator });
      if (verdict.dangerous) {
        ctx.emit({ type: "action_skipped_dangerous", actionId: ctx.actionId, label: u.form.submit.label, locator: u.form.submit.locator, matched: verdict.matched ?? "" });
        return { u, result, cases: [], skip: `the submit control or form action matches the dangerous-action list (${verdict.matched})` };
      }
      if (fillableFields(u.form).length === 0) return { u, result, cases: [], skip: "the form has no fields to validate" };
      const planned = planCases(u.form, ctx.runId, opts.maxCasesPerForm);
      const cases = [...planned.cases];
      if (doValidSubmit) cases.push(validCase(u.form));
      if (cases.length === 0) return { u, result, cases, skip: "no client-side constraints (required, type, pattern, length, range) to test" };
      return { u, result, cases, skip: undefined as string | undefined, note: planned.note };
    });
    for (const p of plans) if (p.skip) p.result.skippedReason = p.skip;

    const total = plans.reduce((a, p) => a + (p.skip ? 0 : p.cases.length), 0);
    let done = 0;
    ctx.progress(0, total, `${plans.filter((p) => !p.skip).length} form(s), ${total} case(s)`);

    const tests: GeneratedTest[] = [];
    const records: TestRecord[] = [];
    const guard = new RequestGuard({
      mode,
      origins: origins(ctx),
      onBlocked: (info) => ctx.emit({ type: "request_blocked", actionId: ctx.actionId, method: info.method, url: info.url, reason: info.reason ?? "" }),
    });

    const browser = await ctx.launchBrowser();
    let context: BrowserContext | null = null;
    let firstPage = true;
    try {
      context = await prepareContext(await browser.newContext({ ...GUARDED_CONTEXT_OPTIONS, ...authContextOptions(ctx.settings), viewport: { width: 1280, height: 900 } }));
      await guard.install(context);

      for (const plan of plans) {
        if (plan.skip) continue;
        const { u, result } = plan;
        const form = u.form;
        if (plan.note) ctx.log("info", `${form.id} on ${redactUrl(u.url)}: ${plan.note}`);

        for (const c of plan.cases) {
          if (ctx.signal.aborted) throw new Error("Run cancelled");
          const caseId = hash(ctx.actionId, pathOf(u.url), form.id, c.kind, c.target?.locator ?? "");
          const started = Date.now();
          const fc: FormCase = {
            id: caseId,
            kind: c.kind,
            ...(c.target ? { field: fieldName(c.target) } : {}),
            ...(c.target && c.overrides.has(c.target) ? { value: displayValue(c.target, c.overrides.get(c.target)!) } : {}),
            expected: c.expected,
            outcome: "skipped",
            passed: false,
          };
          let filled: FilledField[] = [];
          const page = await context.newPage();
          try {
            await page.goto(u.url, { waitUntil: "domcontentloaded", timeout: 20_000 });
            await page.waitForTimeout(300);
            await dismissCookieBanner(page, { waitMs: firstPage ? 1500 : 250 }).catch(() => false);
            firstPage = false;
            if ((await page.locator(form.locator).count()) === 0) throw new Error(`form ${form.locator} not found on the page`);

            const values = caseValues(form, c, ctx.runId);
            filled = await fillFields(page, form, values);

            if (c.checkTruncation !== undefined && c.target) {
              const len = await valueLength(page, form, c.target);
              if (len <= c.checkTruncation) {
                fc.outcome = "error-shown";
                fc.passed = true;
                fc.note = `the browser kept ${len} of ${c.checkTruncation + 1} characters (maxlength ${c.checkTruncation})`;
              } else {
                const r = await submitAndClassify(page, form, guard, { target: c.target, approved: false });
                fc.outcome = r.outcome;
                fc.passed = r.outcome === "error-shown";
                fc.note = r.note;
              }
            } else {
              const approved = c.kind === "valid-submit";
              const r = await submitAndClassify(page, form, guard, { target: c.target, approved });
              fc.outcome = r.outcome;
              fc.passed = approved ? r.outcome === "accepted" : r.outcome === "error-shown";
              fc.note = r.note;
            }
          } catch (err) {
            fc.outcome = "skipped";
            fc.passed = false;
            fc.note = `could not run: ${(err instanceof Error ? err.message : String(err)).split("\n")[0]}`;
          } finally {
            await page.close().catch(() => undefined);
          }
          result.cases.push(fc);
          done++;
          ctx.progress(done, total, `${form.id}: ${c.kind}${fc.field ? ` (${fc.field})` : ""} → ${fc.outcome}`);
          ctx.event("form_case", { pageId: u.pageId, formId: form.id, case: fc });

          // Invalid cases become tests (step format); valid submits and the maxlength
          // truncation check are not expressible as replayable read-only tests.
          if (c.kind !== "valid-submit" && c.checkTruncation === undefined) {
            const { test, record } = buildTest(ctx.actionId, u, c, fc, filled, Date.now() - started);
            tests.push(test);
            records.push(record);
          }
        }
        reportForm(ctx, u, result);
      }
    } finally {
      await context?.close().catch(() => undefined);
      await browser.close().catch(() => undefined);
    }

    if (mode === "read-only" && guard.mutatingRequestsSent > 0) {
      // Should be impossible (the guard aborts every mutating request in read-only mode).
      ctx.log("error", `${guard.mutatingRequestsSent} mutating request(s) were sent in read-only mode`);
    }
    return {
      mode,
      forms: plans.map((p) => p.result),
      mutatingRequestsSent: guard.mutatingRequestsSent,
      blockedRequests: guard.blocked.length,
      tests,
      records,
    };
  },

  summarize: (d) => {
    const cases = d.forms.flatMap((f) => f.cases);
    const passed = cases.filter((c) => c.passed).length;
    const skipped = cases.filter((c) => c.outcome === "skipped").length;
    const failed = cases.length - passed - skipped;
    const tested = d.forms.filter((f) => !f.skippedReason).length;
    return {
      score: cases.length - skipped ? Math.round((passed / (cases.length - skipped)) * 100) : undefined,
      metrics: [
        { label: "Mode", value: d.mode, tone: d.mode === "read-only" ? "good" : "warn" },
        { label: "Forms tested", value: tested },
        { label: "Forms skipped", value: d.forms.length - tested, tone: d.forms.length > tested ? "warn" : "good" },
        { label: "Cases passed", value: `${passed}/${cases.length}`, tone: failed ? "bad" : "good" },
        { label: "Submissions blocked by the guard", value: d.blockedRequests },
        { label: "Mutating requests sent", value: d.mutatingRequestsSent, tone: d.mode === "read-only" && d.mutatingRequestsSent > 0 ? "bad" : "good" },
      ],
      tests: {
        passed: d.records.filter((r) => r.status === "passed").length,
        failed: d.records.filter((r) => r.status === "failed").length,
        skipped: d.records.filter((r) => r.status === "skipped").length,
      },
    };
  },
};

/** One finding per form and rule, listing every failing case. */
function reportForm(ctx: ActionContext, u: Unit, result: FormValidationForm): void {
  const byRule = new Map<string, FormCase[]>();
  for (const c of result.cases) {
    if (c.passed || c.outcome === "skipped" || c.kind === "valid-submit") continue;
    const r = ruleFor(c.kind);
    if (!r) continue;
    byRule.set(r, [...(byRule.get(r) ?? []), c]);
  }
  for (const [r, failing] of byRule) {
    const rule = RULES[r];
    const fields = Array.from(new Set(failing.map((c) => c.field ?? "(whole form)")));
    const lines = failing.map((c) => `${c.kind}${c.field ? ` "${c.field}"` : ""}${c.value !== undefined ? ` = ${JSON.stringify(c.value)}` : ""} → ${c.outcome}${c.note ? ` (${c.note})` : ""}`);
    const blocked = failing.some((c) => c.outcome === "blocked-request");
    ctx.finding({
      ruleId: rule.rule,
      severity: rule.severity,
      title: `${rule.what}: form "${u.form.id}" on ${pathOf(u.url)}`,
      description: `${failing.length} invalid case(s) were not rejected in the browser (fields: ${fields.join(", ")}).${
        blocked ? " The browser sent the form; only the request guard stopped it from reaching the server." : ""
      }`,
      recommendation: rule.fix,
      url: redactUrl(u.url),
      pageId: u.pageId,
      locator: u.form.locator,
      occurrences: failing.length,
      evidence: { snippet: lines.join("\n") },
    });
  }
}

function buildTest(
  actionId: string,
  u: Unit,
  c: PlannedCase,
  fc: FormCase,
  filled: FilledField[],
  durationMs: number
): { test: GeneratedTest; record: TestRecord } {
  const form = u.form;
  const secret = new Set(filled.filter((f) => isSecretField(f.field)).map((f) => f.locator));
  const steps: Step[] = [{ op: "goto", url: u.url }];
  for (const f of filled) {
    if (f.op === "fill") steps.push({ op: "fill", locator: f.locator, value: f.value });
    else if (f.op === "check") steps.push({ op: "check", locator: f.locator });
    else if (f.op === "select") steps.push({ op: "select", locator: f.locator, value: f.value });
  }
  steps.push({ op: "submit", locator: scopedLocator(form, form.submit!.locator) });
  const target: FieldRecord | undefined = c.target;
  const expectIdx = steps.length;
  if (target) steps.push({ op: "expectInvalid", locator: scopedLocator(form, target.locator) });
  steps.push({ op: "expectNoNavigation" });
  const method = form.method.toUpperCase();
  if (method !== "GET") steps.push({ op: "expectNoRequest", method, urlPattern: new URL(form.action).pathname });

  const label = `${c.kind}${fc.field ? ` "${fc.field}"` : ""}`;
  const test: GeneratedTest = {
    id: fc.id,
    actionId,
    title: `Form "${form.id}" on ${pathOf(u.url)}: ${label} is rejected`,
    description: fc.expected,
    pageId: u.pageId,
    pageUrl: redactUrl(u.url),
    tags: ["form-validation", c.kind],
    steps,
  };

  // In-app result, step by step, from what the case observed.
  const skipped = fc.outcome === "skipped";
  const failAt = (s: Step, i: number): string | undefined => {
    if (skipped || fc.passed) return undefined;
    if (s.op === "expectInvalid" || (s.op === "expectNoNavigation" && !target && i === expectIdx)) {
      return `No validation error was shown (outcome: ${fc.outcome})`;
    }
    if (s.op === "expectNoNavigation" && fc.outcome === "navigated") return fc.note ?? "The page navigated";
    if (s.op === "expectNoRequest" && fc.outcome === "blocked-request") return `The browser sent a ${method} request (aborted by the request guard)`;
    return undefined;
  };
  let firstError: string | undefined;
  const stepResults: StepResult[] = steps.map((s, i) => {
    const error = failAt(s, i);
    if (error && !firstError) firstError = error;
    return {
      index: i,
      op: s.op,
      title: stepTitle(s, secret),
      status: skipped ? "skipped" : error ? "failed" : "passed",
      ...(error ? { error } : {}),
      durationMs: 0,
    };
  });
  const record: TestRecord = {
    id: fc.id,
    actionId,
    title: test.title,
    pageId: u.pageId,
    pageUrl: test.pageUrl,
    status: skipped ? "skipped" : fc.passed ? "passed" : "failed",
    durationMs,
    steps: stepResults,
    ...(skipped ? { error: fc.note } : firstError ? { error: firstError } : {}),
  };
  return { test, record };
}

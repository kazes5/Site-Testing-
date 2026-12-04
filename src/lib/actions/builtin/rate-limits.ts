// rate-limits (PLAN.md §2.5, Phase 6 brief): login-like forms (one password field) and any
// other POST forms the user selects get exactly N invalid attempts (option `attempts`,
// default 10, max 100) with dummy credentials. Throttled = 429, Retry-After, a captcha or
// lockout message, or a clear slowdown. A finding when nothing throttles.
// Intrusive: runs only with the per-run opt-in and the typed hostname (checked again here).
// Never real credentials (example.com user, random invalid password, no login session);
// sign-up-like forms are left out unless selected; dangerous forms are never sent.
import crypto from "crypto";
import { request } from "playwright";
import type { ExtractData, FieldRecord, FormRecord } from "../../extract/types";
import { fieldKind, validValue } from "../../forms/cases";
import { redactUrl } from "../../safety/redact";
import { assertIntrusiveAllowed, fetchOnce, originSet, sameOrigin, SECURITY_USER_AGENT, type Fetched } from "../../security/common";
import type { RateLimitResult, RateLimitsData } from "../results";
import type { ActionDefinition } from "../types";

export interface RateLimitsOptions {
  attempts: number; // exactly this many invalid attempts per form (1–100)
  forms: string[]; // extra POST forms to include: "<pageId>:<formId>", or the form's action URL or path
}

export const DUMMY_USERNAME = "qa-ratelimit@example.com";

const SIGNUP = /\b(sign\s?up|register|registration|create\s+(an\s+|your\s+)?account|join)\b/i;
const CAPTCHA = /\b(captcha|recaptcha|hcaptcha|g-recaptcha|cf-turnstile|turnstile)\b/i;
const LOCKOUT =
  /too many (failed |login |sign[- ]?in )?(attempts|requests|tries)|account (has been |is )?(temporarily )?(locked|blocked|suspended)|try again (later|in \d+|in a (few )?(minute|moment)s?)|temporarily (blocked|locked)|rate limit/i;

type Signal = RateLimitResult["signal"];

const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").toLowerCase();

/**
 * The throttling signal of one attempt (slowdown is judged over the whole series). Captcha
 * and lockout wording only counts when it is new compared with the first attempt's answer
 * (`baseline`), so a "rate limited" link in the navigation or an always-present captcha
 * script is not mistaken for throttling. Without a baseline only status and headers count.
 */
export function attemptSignal(res: Pick<Fetched, "status" | "headers" | "body">, baseline?: string): Signal {
  if (res.status === 429) return "429";
  if (res.headers["retry-after"]) return "retry-after";
  if (baseline === undefined) return null;
  if (CAPTCHA.test(res.body) && !CAPTCHA.test(baseline)) return "captcha";
  const lock = plain(res.body).match(LOCKOUT)?.[0];
  if (lock && !plain(baseline).includes(lock)) return "lockout-message";
  return null;
}

/** First attempt (0-based) that is clearly slower than the first three: ≥3× their median and ≥2 s more. */
export function slowdownAt(durations: number[]): number | null {
  if (durations.length < 4) return null;
  const base = [...durations.slice(0, 3)].sort((a, b) => a - b)[1];
  const i = durations.findIndex((d, idx) => idx >= 3 && d >= base * 3 && d >= base + 2000);
  return i < 0 ? null : i;
}

function isPassword(f: FieldRecord): boolean {
  return f.type === "password";
}

export function isLoginForm(form: FormRecord): boolean {
  const pw = form.fields.filter(isPassword);
  if (pw.length !== 1) return false; // none: not a login; two or more: usually sign-up / change password
  const text = [form.name, form.id, form.submit?.label, ...form.fields.map((f) => f.label)].filter(Boolean).join(" ");
  return !SIGNUP.test(text);
}

/** Dummy values: an example.com user, a random invalid password, harmless filler elsewhere. */
function attemptValues(form: FormRecord, runId: string, password: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of form.fields) {
    if (!f.name || f.disabled) continue;
    const kind = fieldKind(f);
    if (isPassword(f)) out[f.name] = password;
    else if (kind === "checkbox") continue;
    else if (kind === "text") {
      const h = `${f.name} ${f.label ?? ""} ${f.type}`.toLowerCase();
      out[f.name] = /user|login|e-?mail|account|name/.test(h) || f.type === "email" ? DUMMY_USERNAME : validValue(f, runId) ?? "qa-test";
    }
  }
  return out;
}

export const rateLimitsAction: ActionDefinition<RateLimitsOptions, RateLimitsData> = {
  id: "rate-limits",
  label: "Rate limits",
  description:
    "Sends a fixed number of invalid login attempts (dummy user, wrong password) to each login form, plus any other forms you select, and checks whether the site starts refusing them (429, Retry-After, captcha, lockout message or slowdown). Needs the intrusive-tests opt-in.",
  category: "Security",
  kind: "site",
  risk: "intrusive",
  dependsOn: ["extract"],
  runsAfter: ["injection"],
  defaultOptions: { attempts: 10, forms: [] },
  parseOptions(raw) {
    const o = { ...this.defaultOptions, ...((raw as object) ?? {}) } as RateLimitsOptions;
    if (!Number.isInteger(o.attempts) || o.attempts < 1 || o.attempts > 100) throw new Error("attempts must be 1–100");
    if (!Array.isArray(o.forms) || o.forms.some((f) => typeof f !== "string" || !f.trim()) || o.forms.length > 50) throw new Error("forms must be a list of up to 50 form references");
    return o;
  },

  async run(ctx, opts) {
    assertIntrusiveAllowed(ctx);
    const extract = ctx.artifact<ExtractData>("extract");
    if (!extract) throw new Error("extract results not found: the extract action must run first");
    const origins = originSet(ctx);
    const selected = new Set(opts.forms.map((f) => f.trim()));

    // Distinct forms (by action), login-like or selected, POST, same-site, not dangerous.
    const forms: { pageId: string; form: FormRecord; action: string; login: boolean }[] = [];
    const seenActions = new Set<string>();
    for (const [pageId, page] of Object.entries(extract.pages)) {
      for (const form of page.forms) {
        let action: URL;
        try {
          action = new URL(form.action, page.url);
        } catch {
          continue;
        }
        const login = isLoginForm(form);
        const isSelected = selected.has(`${pageId}:${form.id}`) || selected.has(action.toString()) || selected.has(action.pathname);
        if (!login && !isSelected) continue;
        const key = `${action.origin}${action.pathname}`;
        if (seenActions.has(key)) continue;
        seenActions.add(key);
        if (form.method.toUpperCase() !== "POST") {
          ctx.log("info", `rate-limits: form ${form.id} on ${redactUrl(page.url)} skipped (not a POST form)`);
          continue;
        }
        if (!sameOrigin(action.toString(), origins)) {
          ctx.log("info", `rate-limits: form ${form.id} on ${redactUrl(page.url)} skipped (sends to another site)`);
          continue;
        }
        const verdict = ctx.guard.check({ label: form.submit?.label ?? null, formAction: form.action, locator: form.submit?.locator ?? null });
        if (verdict.dangerous) {
          ctx.emit({ type: "action_skipped_dangerous", actionId: ctx.actionId, label: form.submit?.label ?? null, locator: form.submit?.locator, matched: verdict.matched ?? "" });
          ctx.log("info", `rate-limits: form ${form.id} on ${redactUrl(page.url)} skipped: matches the dangerous-action list (${verdict.matched})`);
          continue;
        }
        forms.push({ pageId, form, action: action.toString(), login });
      }
    }

    const results: RateLimitResult[] = [];
    let requestsSent = 0;
    const total = forms.length * opts.attempts;
    ctx.progress(0, total, `${forms.length} form(s), ${opts.attempts} attempt(s) each`);
    const password = `qa-invalid-${crypto.randomBytes(6).toString("hex")}`; // random, never a real password
    for (const f of forms) {
      // A fresh context per form, without the login session: attempts look like a logged-out visitor.
      const api = await request.newContext({ userAgent: SECURITY_USER_AGENT });
      const statuses: (number | null)[] = [];
      const durations: number[] = [];
      let first: { at: number; signal: Signal } | null = null;
      let baseline = "";
      try {
        const values = attemptValues(f.form, ctx.runId, password);
        for (let i = 0; i < opts.attempts; i++) {
          if (ctx.signal.aborted) throw new Error("Run cancelled");
          const res = await fetchOnce(api, f.action, { method: "POST", form: values });
          requestsSent++;
          statuses.push(res.status);
          durations.push(res.ms);
          if (i === 0) baseline = res.body;
          const s = res.error ? null : attemptSignal(res, i === 0 ? undefined : baseline);
          if (s && !first) first = { at: i + 1, signal: s };
          ctx.progress(requestsSent, total, `${new URL(f.action).pathname}: attempt ${i + 1}`);
        }
      } finally {
        await api.dispose().catch(() => undefined);
      }
      const slow = slowdownAt(durations);
      if (slow !== null && (!first || slow + 1 < first.at)) first = { at: slow + 1, signal: "slowdown" };
      const r: RateLimitResult = {
        pageId: f.pageId,
        url: redactUrl(f.action),
        attempts: opts.attempts,
        statuses,
        throttled: !!first,
        signal: first?.signal ?? null,
        firstThrottledAt: first?.at ?? null,
        formId: f.form.id,
        login: f.login,
        durationsMs: durations,
      };
      results.push(r);
      if (!r.throttled) {
        const path = new URL(f.action).pathname;
        ctx.finding({
          ruleId: "rate-limits:no-throttling",
          severity: f.login ? "moderate" : "minor",
          title: `${f.login ? "Login form" : "Form"} ${path} accepts unlimited attempts`,
          description: `${opts.attempts} invalid attempts in a row (dummy user, wrong password) were all answered normally (statuses: ${Array.from(new Set(statuses)).join(", ")}), with no 429, Retry-After, captcha, lockout message or slowdown.`,
          recommendation: f.login
            ? "Limit failed logins per account and per IP address (for example 5 per minute), answer with 429 and Retry-After or a captcha after that, and alert on bursts of failures."
            : "Limit how often this form can be sent per visitor (for example with a 429 and Retry-After), or add a captcha after repeated submissions.",
          url: r.url,
          pageId: f.pageId,
          locator: f.form.locator,
          evidence: { snippet: `statuses: ${statuses.join(", ")}`, value: opts.attempts },
        });
      }
    }
    ctx.log("info", `rate-limits: ${forms.length} form(s), ${requestsSent} request(s) sent (${opts.attempts} per form)`);
    return { attemptsPerForm: opts.attempts, requestsSent, results };
  },

  summarize: (d) => ({
    metrics: [
      { label: "Forms tested", value: d.results.length },
      { label: "Not throttled", value: d.results.filter((r) => !r.throttled).length, tone: d.results.some((r) => !r.throttled) ? "bad" : "good" },
      { label: "Attempts per form", value: d.attemptsPerForm },
      { label: "Requests sent", value: d.requestsSent },
    ],
  }),
};

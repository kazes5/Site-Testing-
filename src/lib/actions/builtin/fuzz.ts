// fuzz (PLAN.md §2.3): types awkward input into every text-like field (long text, emoji, RTL
// and zero-width characters, an HTML marker, quotes, whitespace) and flags 5xx responses,
// uncaught JS errors, the marker rendered as live HTML, and horizontal overflow.
// Safety: GET forms may be submitted; POST forms only in full mode (inside
// allowSubmissions()); otherwise only client-side behaviour is checked. Forms whose submit
// control or action matches the dangerous-action list are never touched.
import crypto from "crypto";
import type { Page, Response } from "playwright";
import type { ExtractData, FieldRecord, FormRecord } from "../../extract/types";
import { caseValues, fieldKind, fieldName, isSecretField, validCase } from "../../forms/cases";
import { fillFields, scopedLocator } from "../../forms/runner";
import { openGuardedSession } from "../../flows/session";
import { redactUrl } from "../../safety/redact";
import { countRecords, stepTitle } from "../../steps/interpreter";
import type { GeneratedTest, Step, TestRecord } from "../../steps/types";
import type { FuzzData } from "../results";
import type { ActionDefinition, Severity } from "../types";

export interface FuzzOptions {
  maxFields: number;
  longLength: number; // characters in the long-text payload
}

type ProblemKind = "unescaped-output" | "server-error" | "js-error" | "layout-overflow";

const RULES: Record<ProblemKind, { ruleId: string; severity: Severity; what: string; fix: string }> = {
  "unescaped-output": {
    ruleId: "fuzz:unescaped-output",
    severity: "serious",
    what: "Input is shown back as live HTML (not escaped)",
    fix: "Escape user input when writing it into the page (use the template engine's auto-escaping or textContent instead of innerHTML), and add a Content-Security-Policy as a second line of defence.",
  },
  "server-error": {
    ruleId: "fuzz:server-error",
    severity: "serious",
    what: "Unusual input makes the server fail",
    fix: "Validate and normalise input on the server and handle unexpected characters and lengths without a 5xx error; check the server logs for the failing request.",
  },
  "js-error": {
    ruleId: "fuzz:js-error",
    severity: "moderate",
    what: "Unusual input causes a script error",
    fix: "Handle unexpected characters and lengths in the page's scripts (open the browser's developer tools to find the failing code).",
  },
  "layout-overflow": {
    ruleId: "fuzz:layout-overflow",
    severity: "minor",
    what: "Long or unusual input breaks the layout",
    fix: "Let long text wrap (overflow-wrap: anywhere / word-break) and constrain widths so input cannot push the page wider than the screen.",
  },
};

export function fuzzPayloads(token: string, longLength: number): { id: string; value: string }[] {
  const long = "qa-fuzz ".repeat(Math.ceil(longLength / 8)).slice(0, longLength);
  return [
    { id: "long-text", value: long },
    { id: "emoji", value: "qa-fuzz 😀🎉👍🏽 ünïcödé ✓" },
    { id: "rtl-zero-width", value: "‮qa​fuzz‍ مرحبا עברית‬" },
    { id: "html-marker", value: `<b data-qa-fuzz="${token}">qa-fuzz</b>` },
    { id: "quotes", value: `qa-fuzz '"\`;%{}&<>\\` },
    { id: "whitespace", value: "   " },
  ];
}

interface Unit {
  pageId: string;
  url: string;
  form: FormRecord | null;
  field: FieldRecord;
}

function textLike(f: FieldRecord): boolean {
  return f.visible && !f.disabled && fieldKind(f) === "text" && !isSecretField(f) && !["number", "date", "time", "datetime-local", "month", "week", "range", "color"].includes(f.type);
}

function collectUnits(extract: ExtractData): Unit[] {
  const seen = new Set<string>();
  const units: Unit[] = [];
  for (const [pageId, page] of Object.entries(extract.pages)) {
    for (const form of page.forms) {
      const formKey = `${form.method}|${form.action.split("?")[0]}|${form.fields.map((f) => f.name ?? f.locator).join(",")}`;
      for (const field of form.fields.filter(textLike)) {
        const key = `${formKey}|${field.name ?? field.locator}`;
        if (seen.has(key)) continue;
        seen.add(key);
        units.push({ pageId, url: page.url, form, field });
      }
    }
    for (const field of page.looseFields.filter(textLike)) {
      const key = `${new URL(page.url).pathname}|loose|${field.name ?? field.locator}`;
      if (seen.has(key)) continue;
      seen.add(key);
      units.push({ pageId, url: page.url, form: null, field });
    }
  }
  return units;
}

async function overflows(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 4).catch(() => false);
}

async function markerRendered(page: Page, token: string): Promise<boolean> {
  return page.evaluate((t) => !!document.querySelector(`[data-qa-fuzz="${t}"]`), token).catch(() => false);
}

function hash(s: string): string {
  return crypto.createHash("sha1").update(s).digest("hex").slice(0, 10);
}

export const fuzzAction: ActionDefinition<FuzzOptions, FuzzData> = {
  id: "fuzz",
  label: "Fuzzing",
  description:
    "Types awkward input into every text field (very long text, emoji, right-to-left and invisible characters, an HTML marker, quotes, blanks) and flags server errors, script errors, input shown back as live HTML, and broken layout. Search-style (GET) forms are submitted; other forms only with the form-submissions opt-in.",
  category: "Robustness",
  kind: "site",
  risk: "interactive",
  dependsOn: ["extract"],
  defaultOptions: { maxFields: 15, longLength: 1000 },
  parseOptions(raw) {
    const o = { ...this.defaultOptions, ...((raw as object) ?? {}) } as FuzzOptions;
    if (!Number.isInteger(o.maxFields) || o.maxFields < 1 || o.maxFields > 200) throw new Error("maxFields must be 1–200");
    if (!Number.isInteger(o.longLength) || o.longLength < 10 || o.longLength > 20_000) throw new Error("longLength must be 10–20000");
    return o;
  },

  async run(ctx, opts) {
    const extract = ctx.artifact<ExtractData>("extract");
    if (!extract) throw new Error("extract results not found: the extract action must run first");
    const mode = ctx.safety.interactiveMode;
    const token = `qa${hash(ctx.runId)}`;
    const payloads = fuzzPayloads(token, opts.longLength);

    let units = collectUnits(extract);
    if (units.length > opts.maxFields) {
      ctx.log("warn", `${units.length - opts.maxFields} field(s) not fuzzed (option maxFields = ${opts.maxFields})`);
      units = units.slice(0, opts.maxFields);
    }
    // The dangerous-action guard first: a dangerous form is not touched at all.
    const skippedForms = new Set<FormRecord>();
    units = units.filter((u) => {
      if (!u.form) return true;
      const verdict = ctx.guard.check({ label: u.form?.submit?.label ?? null, formAction: u.form?.action ?? null, locator: u.form?.submit?.locator ?? null });
      if (!verdict.dangerous) return true;
      if (!skippedForms.has(u.form!)) {
        skippedForms.add(u.form!);
        ctx.emit({ type: "action_skipped_dangerous", actionId: ctx.actionId, label: u.form?.submit?.label ?? null, locator: u.form?.submit?.locator, matched: verdict.matched ?? "" });
        ctx.log("info", `Form ${u.form!.id} on ${redactUrl(u.url)} skipped: matches the dangerous-action list (${verdict.matched})`);
      }
      return false;
    });

    const fields: FuzzData["fields"] = [];
    const tests: GeneratedTest[] = [];
    const records: TestRecord[] = [];
    const total = units.length * payloads.length;
    let done = 0;
    ctx.progress(0, total, `${units.length} field(s), ${payloads.length} payloads each`);
    if (!units.length) return { mode, fields, tests, records };

    const session = await openGuardedSession(ctx);
    try {
      for (const u of units) {
        const method = (u.form?.method ?? "").toUpperCase();
        const submits = !!u.form?.submit && (method === "GET" || (mode === "full" && method !== "DIALOG"));
        const target = u.form ? scopedLocator(u.form, u.field.locator) : u.field.locator;
        const problems = new Map<ProblemKind, string[]>(); // kind → payload notes
        const note = (k: ProblemKind, s: string) => problems.set(k, [...(problems.get(k) ?? []), s]);
        let markerLeaked = false;
        let markerChecked = false;

        for (const p of payloads) {
          if (ctx.signal.aborted) throw new Error("Run cancelled");
          const page = await session.newPage();
          const pageErrors: string[] = [];
          const serverErrors: string[] = [];
          page.on("pageerror", (e) => pageErrors.push(e.message.split("\n")[0].slice(0, 160)));
          page.on("response", (r: Response) => {
            if (r.status() >= 500) serverErrors.push(`${r.request().method()} ${redactUrl(r.url())} → ${r.status()}`);
          });
          try {
            await page.goto(u.url, { waitUntil: "domcontentloaded", timeout: 20_000 });
            await page.waitForTimeout(250);
            const overflowBefore = await overflows(page);
            pageErrors.length = 0;
            serverErrors.length = 0;
            if (u.form && submits) {
              const values = caseValues(u.form, validCase(u.form), ctx.runId);
              values.set(u.field, p.value);
              await fillFields(page, u.form, values);
            } else {
              await page.locator(target).first().fill(p.value, { timeout: 4000 });
            }
            await page.waitForTimeout(150);
            let leaked = await markerRendered(page, token); // client-side rendering of the input
            if (submits && !leaked) {
              const click = async () => {
                await page.locator(u.form!.locator).first().locator(u.form!.submit!.locator).first().click({ timeout: 4000 });
                await page.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => undefined);
                await page.waitForTimeout(400);
              };
              // GET submits pass the guard anyway; POST submits are only reached in full mode.
              if (method === "GET") await click();
              else await session.requestGuard.allowSubmissions(click);
              leaked = await markerRendered(page, token);
            }
            if (p.id === "html-marker") {
              markerChecked = true;
              markerLeaked = leaked;
            }
            if (leaked) note("unescaped-output", `${p.id}: the marker <b data-qa-fuzz> was rendered as an element${submits ? ` on ${new URL(page.url()).pathname}` : " while typing"}`);
            if (serverErrors.length) note("server-error", `${p.id}: ${serverErrors[0]}`);
            if (pageErrors.length) note("js-error", `${p.id}: ${pageErrors[0]}`);
            if (!overflowBefore && (await overflows(page))) note("layout-overflow", `${p.id}: the page became wider than the window`);
          } catch (err) {
            ctx.log("warn", `fuzz ${fieldName(u.field)} on ${redactUrl(u.url)} (${p.id}): ${(err instanceof Error ? err.message : String(err)).split("\n")[0]}`);
          } finally {
            await page.close().catch(() => undefined);
          }
          ctx.progress(++done, total, `${fieldName(u.field)}: ${p.id}`);
        }

        fields.push({ pageId: u.pageId, url: redactUrl(u.url), formId: u.form?.id ?? null, field: fieldName(u.field), payloads: payloads.length, problems: Array.from(problems.values()).reduce((a, l) => a + l.length, 0) });
        for (const [kind, notes] of problems) {
          const r = RULES[kind];
          ctx.finding({
            ruleId: r.ruleId,
            severity: r.severity,
            title: `${r.what}: "${fieldName(u.field)}" on ${new URL(u.url).pathname}`,
            description: `${notes.length} payload(s) caused this:\n${notes.join("\n")}`,
            recommendation: r.fix,
            url: redactUrl(u.url),
            pageId: u.pageId,
            locator: target,
            occurrences: notes.length,
            evidence: { snippet: notes.join("\n") },
          });
        }

        // The HTML-marker case as a replayable test: the marker must never become an element.
        if (markerChecked) {
          const marker = payloads.find((p) => p.id === "html-marker")!.value;
          const steps: Step[] = [{ op: "goto", url: u.url }, { op: "fill", locator: target, value: marker }];
          if (submits && method === "GET") steps.push({ op: "submit", locator: scopedLocator(u.form!, u.form!.submit!.locator) });
          steps.push({ op: "expectHidden", locator: `[data-qa-fuzz="${token}"]` });
          const test: GeneratedTest = {
            id: `fuzz-${hash(`${u.url}|${target}`)}`,
            actionId: ctx.actionId,
            title: `"${fieldName(u.field)}" on ${new URL(u.url).pathname} shows HTML input as text`,
            pageId: u.pageId,
            pageUrl: redactUrl(u.url),
            tags: ["fuzz", "html-marker"],
            steps,
          };
          tests.push(test);
          const record: TestRecord = {
            id: test.id,
            actionId: ctx.actionId,
            title: test.title,
            pageId: u.pageId,
            pageUrl: test.pageUrl,
            status: markerLeaked ? "failed" : "passed",
            durationMs: 0,
            steps: steps.map((s, index) => {
              const failed = markerLeaked && s.op === "expectHidden";
              return { index, op: s.op, title: stepTitle(s), status: failed ? ("failed" as const) : ("passed" as const), durationMs: 0, ...(failed ? { error: "The marker was rendered as a live HTML element" } : {}) };
            }),
            ...(markerLeaked ? { error: "The marker was rendered as a live HTML element" } : {}),
          };
          records.push(record);
          ctx.emit({ type: "test_result", actionId: ctx.actionId, record });
        }
      }
    } finally {
      await session.close();
    }
    if (mode === "read-only" && session.requestGuard.mutatingRequestsSent > 0) {
      ctx.log("error", `${session.requestGuard.mutatingRequestsSent} mutating request(s) were sent in read-only mode`);
    }
    return { mode, fields, tests, records };
  },

  summarize: (d) => ({
    metrics: [
      { label: "Mode", value: d.mode, tone: d.mode === "read-only" ? "good" : "warn" },
      { label: "Fields fuzzed", value: d.fields.length },
      { label: "Fields with problems", value: d.fields.filter((f) => f.problems > 0).length, tone: d.fields.some((f) => f.problems > 0) ? "bad" : "good" },
      { label: "Problems", value: d.fields.reduce((a, f) => a + f.problems, 0) },
    ],
    tests: countRecords(d.records),
  }),
};

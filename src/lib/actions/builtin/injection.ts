// injection (PLAN.md §2.5, Phase 6 brief): harmless markers only. Into every URL query
// parameter and GET form field (POST forms only in full mode) goes, one request each:
//   - an XSS marker  <b data-qa-inj="<token>">qa-inj</b>  (an inert bold tag, no script);
//   - the usual value plus a single quote  '  to provoke SQL error messages.
// Reported: the marker reflected unescaped (or turned into a live element by the page's own
// scripts, checked in a guarded browser), SQL error signatures, and 5xx answers.
// Intrusive: runs only with the per-run opt-in and the typed hostname (checked again here).
// Forms or URLs matching the dangerous-action list are never sent; nothing goes off-site.
import { request, type Browser, type BrowserContext } from "playwright";
import type { ExtractData, FieldRecord, FormRecord } from "../../extract/types";
import { authContextOptions, prepareContext } from "../../browserContext";
import { fieldKind, isSecretField, validValue } from "../../forms/cases";
import { scopedLocator } from "../../forms/runner";
import { readSitemap } from "../../flows/session";
import { GUARDED_CONTEXT_OPTIONS, RequestGuard } from "../../safety/requestGuard";
import { REDACTED, redactUrl } from "../../safety/redact";
import {
  assertIntrusiveAllowed,
  errLine,
  fetchOnce,
  makeScrubber,
  originSet,
  sameOrigin,
  SECURITY_USER_AGENT,
  seenUrls,
  shortHash,
} from "../../security/common";
import type { InjectionData, InjectionResult } from "../results";
import type { ActionContext, ActionDefinition } from "../types";

export interface InjectionOptions {
  maxTargets: number; // parameters + form fields; two requests each
}

/** Error messages databases and drivers print on a stray quote. */
export const SQL_ERROR_SIGNATURES: RegExp[] = [
  /you have an error in your sql syntax/i,
  /warning: mysqli?_/i,
  /unclosed quotation mark after the character string/i,
  /quoted string not properly terminated/i,
  /unterminated quoted string at or near/i,
  /syntax error at or near/i,
  /pg_query\(\)|PG::SyntaxError|org\.postgresql\.util\.PSQLException/i,
  /\bORA-\d{5}\b/,
  /SQLSTATE\[\w+\]/i,
  /sqlite3?\.OperationalError|SQLITE_ERROR|near ".{1,40}": syntax error/i,
  /Microsoft OLE DB Provider for (SQL Server|ODBC)/i,
  /\[ODBC [^\]]*Driver\]/i,
  /com\.mysql\.jdbc|java\.sql\.SQLException/i,
];

export function hasSqlError(body: string): boolean {
  return SQL_ERROR_SIGNATURES.some((re) => re.test(body));
}

export function xssMarker(token: string): string {
  return `<b data-qa-inj="${token}">qa-inj</b>`;
}

interface Target {
  key: string;
  pageId: string;
  pageUrl: string;
  method: "GET" | "POST";
  action: string; // URL without the probed value (forms: action without query)
  kind: "param" | "field";
  name: string;
  label: string; // "param:q" / "field:<locator>"
  locator?: string; // scoped field locator (forms)
  base: Record<string, string>; // the other parameters / fields
  original: string;
  skip?: string;
}

function textLike(f: FieldRecord): boolean {
  return !!f.name && !f.disabled && fieldKind(f) === "text" && !isSecretField(f) && !["number", "date", "time", "datetime-local", "month", "week", "range", "color"].includes(f.type);
}

/** The other fields of a form, with harmless valid values (dummy data only). */
function formBase(form: FormRecord, runId: string, except: FieldRecord): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of form.fields) {
    if (!f.name || f === except || f.disabled) continue;
    const kind = fieldKind(f);
    if (kind === "checkbox") out[f.name] = "on";
    else if (kind === "text") out[f.name] = validValue(f, runId) ?? "qa-test";
  }
  return out;
}

function collectTargets(ctx: ActionContext, extract: ExtractData | undefined, origins: Set<string>): Target[] {
  const targets = new Map<string, Target>();
  const sitemap = readSitemap(ctx.runDir);
  const pageIdByUrl = new Map<string, string>();
  for (const p of sitemap?.pages ?? []) {
    pageIdByUrl.set(p.url, p.id);
    if (p.finalUrl) pageIdByUrl.set(p.finalUrl, p.id);
  }
  // 1. Query parameters of URLs seen in the run (crawl + flows' GET calls).
  for (const s of seenUrls(ctx)) {
    const u = new URL(s.url);
    for (const [name, value] of u.searchParams) {
      if (value.includes(REDACTED)) continue;
      const action = `${u.origin}${u.pathname}`;
      const key = `GET|${action}|${name}`;
      if (targets.has(key)) continue;
      const base = Object.fromEntries(Array.from(u.searchParams).filter(([k]) => k !== name));
      targets.set(key, { key, pageId: pageIdByUrl.get(s.url) ?? "", pageUrl: s.url, method: "GET", action, kind: "param", name, label: `param:${name}`, base, original: value });
    }
  }
  // 2. Form fields (GET always, POST only in full mode).
  for (const [pageId, page] of Object.entries(extract?.pages ?? {})) {
    for (const form of page.forms) {
      const method = form.method.toUpperCase();
      if (method !== "GET" && method !== "POST") continue;
      let actionUrl: URL;
      try {
        actionUrl = new URL(form.action, page.url);
      } catch {
        continue;
      }
      const action = `${actionUrl.origin}${actionUrl.pathname}`;
      const verdict = ctx.guard.check({ label: form.submit?.label ?? null, formAction: form.action, locator: form.submit?.locator ?? null });
      let skip: string | undefined;
      if (verdict.dangerous) skip = `form matches the dangerous-action list (${verdict.matched})`;
      else if (!sameOrigin(action, origins)) skip = "form sends to another site";
      else if (method === "POST" && ctx.safety.interactiveMode !== "full") skip = "POST forms are only tested in full mode (form submissions allowed for this run)";
      for (const field of form.fields.filter(textLike)) {
        const key = `${method}|${action}|${field.name}`;
        if (targets.has(key)) continue;
        const base = method === "GET" ? { ...Object.fromEntries(actionUrl.searchParams), ...formBase(form, ctx.runId, field) } : formBase(form, ctx.runId, field);
        targets.set(key, {
          key,
          pageId,
          pageUrl: page.url,
          method,
          action: method === "GET" ? action : actionUrl.toString(),
          kind: "field",
          name: field.name!,
          label: `field:${field.locator}`,
          locator: scopedLocator(form, field.locator),
          base,
          original: validValue(field, ctx.runId) ?? "qa-test",
          ...(skip ? { skip } : {}),
        });
        if (verdict.dangerous && skip) {
          ctx.emit({ type: "action_skipped_dangerous", actionId: ctx.actionId, label: form.submit?.label ?? null, locator: form.submit?.locator, matched: verdict.matched ?? "" });
        }
      }
    }
  }
  // URL parameter targets must also pass the guard (no ?action=delete style URLs).
  for (const t of targets.values()) {
    if (t.skip || t.kind !== "param") continue;
    const v = ctx.guard.check({ href: t.pageUrl });
    if (v.dangerous) t.skip = `URL matches the dangerous-action list (${v.matched})`;
  }
  return Array.from(targets.values());
}

function probeUrl(t: Target, value: string): string {
  const u = new URL(t.action);
  for (const [k, v] of Object.entries(t.base)) u.searchParams.set(k, v);
  u.searchParams.set(t.name, value);
  return u.toString();
}

/** Lazily opened guarded browser (read-only request guard, the run's session) for DOM checks. */
class DomChecker {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private guard: RequestGuard;
  private issued = 0;
  constructor(private readonly ctx: ActionContext, origins: Set<string>) {
    this.guard = new RequestGuard({ mode: "read-only", origins: Array.from(origins) });
  }
  get requestsSent(): number {
    return Math.max(0, this.issued - this.guard.blocked.length);
  }
  /** True when an element carrying the token exists in the rendered page. */
  async markerInDom(url: string, token: string): Promise<boolean> {
    if (!this.context) {
      this.browser = await this.ctx.launchBrowser();
      this.context = await prepareContext(await this.browser.newContext({ ...GUARDED_CONTEXT_OPTIONS, ...authContextOptions(this.ctx.settings) }));
      await this.guard.install(this.context);
      this.context.on("request", () => this.issued++);
    }
    const page = await this.context.newPage();
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });
      await page.waitForTimeout(300);
      return await page.evaluate((t) => !!document.querySelector(`[data-qa-inj="${t}"]`), token);
    } finally {
      await page.close().catch(() => undefined);
    }
  }
  async close(): Promise<void> {
    await this.context?.close().catch(() => undefined);
    await this.browser?.close().catch(() => undefined);
  }
}

export const injectionAction: ActionDefinition<InjectionOptions, InjectionData> = {
  id: "injection",
  label: "Injection & XSS",
  description:
    "Sends harmless markers (an inert HTML tag and a single quote) into URL parameters and search-style form fields, and reports input shown back unescaped, database error messages and server errors. Other forms only with the form-submissions opt-in. Needs the intrusive-tests opt-in.",
  category: "Security",
  kind: "site",
  risk: "intrusive",
  dependsOn: ["extract"],
  runsAfter: ["flows"],
  defaultOptions: { maxTargets: 40 },
  parseOptions(raw) {
    const o = { ...this.defaultOptions, ...((raw as object) ?? {}) } as InjectionOptions;
    if (!Number.isInteger(o.maxTargets) || o.maxTargets < 1 || o.maxTargets > 300) throw new Error("maxTargets must be 1–300");
    return o;
  },

  async run(ctx, opts) {
    assertIntrusiveAllowed(ctx);
    const extract = ctx.artifact<ExtractData>("extract");
    if (!extract) throw new Error("extract results not found: the extract action must run first");
    const mode = ctx.safety.interactiveMode;
    const { storageState } = authContextOptions(ctx.settings);
    const scrub = makeScrubber([storageState]);
    const origins = originSet(ctx);

    let targets = collectTargets(ctx, extract, origins);
    const runnable = targets.filter((t) => !t.skip);
    if (runnable.length > opts.maxTargets) {
      const dropped = new Set(runnable.slice(opts.maxTargets).map((t) => t.key));
      ctx.log("warn", `${dropped.size} parameter(s)/field(s) not tested (option maxTargets = ${opts.maxTargets})`);
      targets = targets.filter((t) => !dropped.has(t.key));
    }

    const results: InjectionResult[] = [];
    let requestsSent = 0;
    const total = targets.filter((t) => !t.skip).length * 2;
    let done = 0;
    ctx.progress(0, total, `${targets.length} parameter(s) and field(s)`);
    const api = await request.newContext({ userAgent: SECURITY_USER_AGENT, ...(storageState ? { storageState } : {}) });
    const dom = new DomChecker(ctx, origins);
    try {
      for (const t of targets) {
        const common = { pageId: t.pageId, url: redactUrl(t.pageUrl), target: t.label, method: t.method, action: redactUrl(t.action) };
        if (t.skip) {
          results.push({ ...common, payloadKind: "xss-marker", outcome: "skipped", note: t.skip });
          continue;
        }
        const token = `qi${shortHash(`${ctx.runId}|${t.key}`, 10)}`;
        const send = async (value: string) => {
          if (ctx.signal.aborted) throw new Error("Run cancelled");
          requestsSent++;
          return t.method === "GET" ? fetchOnce(api, probeUrl(t, value)) : fetchOnce(api, t.action, { method: "POST", form: { ...t.base, [t.name]: value } });
        };
        const serverErrors: string[] = [];

        // XSS marker
        const marker = xssMarker(token);
        const x = await send(marker);
        let xOutcome: InjectionResult["outcome"];
        let xNote: string | undefined;
        if (x.error) {
          xOutcome = "no-reflection";
          xNote = `request failed: ${scrub(x.error)}`;
        } else if (x.body.includes(marker)) {
          xOutcome = "reflected-unescaped";
          xNote = "the marker came back as live HTML in the response";
        } else if (x.body.includes(token)) {
          xOutcome = "escaped";
          if (t.method === "GET" && /html/i.test(x.headers["content-type"] ?? "")) {
            try {
              if (await dom.markerInDom(probeUrl(t, marker), token)) {
                xOutcome = "script-executed";
                xNote = "the page's own scripts turned the escaped marker into a live element";
              }
            } catch (err) {
              xNote = `browser check failed: ${scrub(errLine(err))}`;
            }
          }
        } else xOutcome = "no-reflection";
        if (x.status !== null && x.status >= 500) {
          serverErrors.push(`marker → ${x.status}`);
          xNote = [xNote, `server error ${x.status}`].filter(Boolean).join("; ");
        }
        results.push({ ...common, payloadKind: "xss-marker", outcome: xOutcome, status: x.status, ...(xNote ? { note: xNote } : {}) });
        ctx.progress(++done, total, `${t.label} (marker)`);

        // Single quote
        const q = await send(`${t.original}'`);
        let qOutcome: InjectionResult["outcome"] = "no-reflection";
        let qNote: string | undefined;
        if (q.error) qNote = `request failed: ${scrub(q.error)}`;
        else if (hasSqlError(q.body)) {
          qOutcome = "sql-error";
          qNote = "a database error message appeared after adding a single quote";
        }
        if (q.status !== null && q.status >= 500) {
          serverErrors.push(`quote → ${q.status}`);
          qNote = [qNote, `server error ${q.status}`].filter(Boolean).join("; ");
        }
        results.push({ ...common, payloadKind: "sql-quote", outcome: qOutcome, status: q.status, ...(qNote ? { note: qNote } : {}) });
        ctx.progress(++done, total, `${t.label} (quote)`);

        // Findings for this target
        const where = `${t.kind === "param" ? "parameter" : "field"} "${t.name}" of ${new URL(t.action).pathname}`;
        const findingBase = { url: redactUrl(t.action), pageId: t.pageId || undefined, locator: t.locator ?? t.label };
        if (xOutcome === "reflected-unescaped" || xOutcome === "script-executed") {
          ctx.finding({
            ...findingBase,
            ruleId: "injection:reflected-unescaped",
            severity: "serious",
            title: `Input shown back unescaped: ${where}`,
            description: `A harmless marker (an inert <b> tag) sent in the ${where} (${t.method}) ${xOutcome === "script-executed" ? "was turned into a live page element by the page's scripts" : "came back as live HTML in the response"}.`,
            recommendation:
              "Escape user input wherever it is written into the page (template auto-escaping, textContent instead of innerHTML), and add a Content-Security-Policy as a second line of defence.",
            evidence: { snippet: `${t.method} ${t.label}: ${xOutcome}` },
          });
        }
        if (qOutcome === "sql-error") {
          ctx.finding({
            ...findingBase,
            ruleId: "injection:sql-error",
            severity: "serious",
            title: `Database error message on a quote: ${where}`,
            description: `Adding a single quote to the ${where} (${t.method}) produced a database error message${q.status ? ` (status ${q.status})` : ""}. This usually means the input is put into a database query without parameters.`,
            recommendation:
              "Use parameterised queries (prepared statements) for every database access with user input, and show a generic error page instead of database messages.",
            evidence: { snippet: `${t.method} ${t.label}: sql error signature, status ${q.status ?? "?"}` },
          });
        } else if (serverErrors.length) {
          ctx.finding({
            ...findingBase,
            ruleId: "injection:server-error",
            severity: "moderate",
            title: `Server error on special characters: ${where}`,
            description: `The ${where} (${t.method}) answered with a server error for harmless special characters: ${serverErrors.join(", ")}.`,
            recommendation: "Validate and handle unexpected characters on the server without failing; check the server logs for these requests.",
            evidence: { snippet: serverErrors.join(", ") },
          });
        }
      }
    } finally {
      await api.dispose().catch(() => undefined);
      await dom.close();
    }
    requestsSent += dom.requestsSent;
    ctx.log("info", `injection: ${targets.length} parameter(s)/field(s), ${requestsSent} request(s) sent (${mode} mode; harmless markers only)`);
    return { mode, requestsSent, results };
  },

  summarize: (d) => {
    const flagged = d.results.filter((r) => r.outcome === "reflected-unescaped" || r.outcome === "script-executed" || r.outcome === "sql-error").length;
    return {
      metrics: [
        { label: "Mode", value: d.mode, tone: d.mode === "read-only" ? "good" : "warn" },
        { label: "Probes", value: d.results.filter((r) => r.outcome !== "skipped").length },
        { label: "Flagged", value: flagged, tone: flagged ? "bad" : "good" },
        { label: "Skipped", value: d.results.filter((r) => r.outcome === "skipped").length },
        { label: "Requests sent", value: d.requestsSent },
      ],
    };
  },
};

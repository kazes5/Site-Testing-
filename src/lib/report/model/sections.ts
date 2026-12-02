// One report section per action of the run, in catalog order: what it checks, its metrics
// and tests, findings grouped by rule, and action-specific visuals (tables and screenshots).
// Visuals that only make sense to developers are limited to the technical edition.
import type {
  ActionResultResponse,
  AiPlanData,
  FormCase,
  FormCaseKind,
  FormValidationData,
  HeaderCheckPage,
  HeadersData,
  LinksData,
  RunSuiteData,
  SmokeData,
  SuiteData,
} from "../../actions/results";
import type { ExtractData } from "../../extract/types";
import { cspWeaknesses, parseCsp } from "../../checks/headers";
import type { ActionState } from "../../runs/types";
import type { TestRecord } from "../../steps/types";
import type { ReportSection, ReportVisual } from "../types";
import { actionCategory, catalogEntry } from "./catalog";
import { groupFindings } from "./issues";
import type { RunInputs } from "./load";
import { pathOf, redactText, runRelative } from "./text";

const MAX_ROWS = 200;
const MAX_SCREENSHOTS = 6;

type VisualBuilder = (data: any, inputs: RunInputs) => ReportVisual[];

function table(title: string, columns: string[], rows: (string | number)[][], edition?: ReportVisual["edition"]): ReportVisual | null {
  if (!rows.length) return null;
  return { kind: "table", title, table: { columns, rows: rows.slice(0, MAX_ROWS) }, ...(edition ? { edition } : {}) };
}

function compact(list: (ReportVisual | null | undefined)[]): ReportVisual[] {
  return list.filter((v): v is ReportVisual => !!v);
}

function pageLabel(inputs: RunInputs, pageId: string | undefined, url?: string): string {
  const page = pageId ? inputs.sitemap?.pages.find((p) => p.id === pageId) : undefined;
  return pathOf(redactText(page?.url ?? url ?? pageId ?? "", 500));
}

function failureScreenshots(records: TestRecord[], titleOf: (r: TestRecord) => string, edition?: ReportVisual["edition"]): ReportVisual[] {
  const out: ReportVisual[] = [];
  for (const r of records) {
    if (out.length >= MAX_SCREENSHOTS) break;
    const file = r.status === "failed" ? runRelative(r.screenshot) : null;
    if (file) out.push({ kind: "screenshot", title: titleOf(r), file, ...(edition ? { edition } : {}) });
  }
  return out;
}

// ---------- per action ----------

const smokeVisuals: VisualBuilder = (d: SmokeData, inputs) => {
  const pages = Array.isArray(d?.pages) ? d.pages : [];
  const failing = pages.filter((p) => !p.passed);
  return compact([
    table(
      "Pages with problems",
      ["Page", "Status", "Script errors", "Failed requests", "Insecure files"],
      failing.map((p) => [pathOf(redactText(p.url, 500)), p.status || "no response", (p.consoleErrors?.length ?? 0) + (p.pageErrors?.length ?? 0), p.failedRequests?.length ?? 0, p.mixedContent?.length ?? 0])
    ),
    ...failureScreenshots(Array.isArray(d?.records) ? d.records : [], (r) => `Page with problems: ${pageLabel(inputs, r.pageId, r.pageUrl)}`),
  ]);
};

const linksVisuals: VisualBuilder = (d: LinksData, inputs) => {
  const links = Array.isArray(d?.links) ? d.links : [];
  const broken = links.filter((l) => !l.ok && l.checkedWith !== "skipped");
  const chains = links.filter((l) => (l.redirectChain?.length ?? 0) > 1);
  const manual = links.filter((l) => l.ok && l.external && l.error && /manually/.test(l.error));
  const pagesList = (ids: string[]) => {
    const shown = ids.slice(0, 3).map((id) => pageLabel(inputs, id));
    return `${shown.join(", ")}${ids.length > 3 ? ` and ${ids.length - 3} more` : ""}`;
  };
  return compact([
    table(
      "Broken links",
      ["Link", "Result", "Found on"],
      broken.map((l) => [redactText(l.url, 500), l.status !== null ? `HTTP ${l.status}` : "could not be reached", pagesList(l.foundOn ?? [])])
    ),
    table(
      "Redirect chains",
      ["Link", "Redirects", "Final address"],
      chains.map((l) => [redactText(l.url, 500), l.redirectChain.length, redactText(l.finalUrl ?? "", 500)]),
      "technical"
    ),
    table(
      "External links to check by hand",
      ["Link", "Found on"],
      manual.map((l) => [redactText(l.url, 500), pagesList(l.foundOn ?? [])])
    ),
  ]);
};

export const CASE_LABEL: Record<FormCaseKind, string> = {
  "empty-submit": "Empty form",
  "required-blank": "Required field blank",
  "bad-format": "Wrong format",
  "too-short": "Too short",
  "too-long": "Too long",
  "below-min": "Below minimum",
  "above-max": "Above maximum",
  "valid-submit": "Valid entry",
};
const CASE_ORDER = Object.keys(CASE_LABEL) as FormCaseKind[];

function matrixCell(cases: FormCase[]): string {
  if (!cases.length) return "Not tested";
  const ran = cases.filter((c) => c.outcome !== "skipped");
  if (!ran.length) return "Skipped";
  const failed = ran.filter((c) => !c.passed).length;
  if (failed) return `Fail (${failed} of ${ran.length})`;
  return ran.length > 1 ? `Pass (${ran.length})` : "Pass";
}

const OUTCOME_TEXT: Record<FormCase["outcome"], string> = {
  "error-shown": "error shown",
  "no-error": "no error shown",
  "blocked-request": "sent; stopped by the safety guard",
  navigated: "page navigated",
  accepted: "accepted",
  skipped: "skipped",
};

const formValidationVisuals: VisualBuilder = (d: FormValidationData, inputs) => {
  const forms = Array.isArray(d?.forms) ? d.forms : [];
  const tested = forms.filter((f) => !f.skippedReason);
  const kinds = CASE_ORDER.filter((k) => tested.some((f) => (f.cases ?? []).some((c) => c.kind === k)));
  const formName = (f: (typeof forms)[number]) => `${f.formId} (${pageLabel(inputs, f.pageId, f.url)})`;
  return compact([
    table(
      "Validation results per form",
      ["Form", ...kinds.map((k) => CASE_LABEL[k])],
      tested.map((f) => [formName(f), ...kinds.map((k) => matrixCell((f.cases ?? []).filter((c) => c.kind === k)))])
    ),
    table(
      "Forms not tested",
      ["Form", "Reason"],
      forms.filter((f) => f.skippedReason).map((f) => [formName(f), redactText(f.skippedReason ?? "", 500)])
    ),
    table(
      "Every case",
      ["Form", "Case", "Field", "Value typed", "Outcome", "Result"],
      tested.flatMap((f) =>
        (f.cases ?? []).map((c) => [
          formName(f),
          CASE_LABEL[c.kind] ?? c.kind,
          redactText(c.field ?? "(whole form)", 200),
          c.value === undefined ? "" : redactText(JSON.stringify(c.value), 200),
          `${OUTCOME_TEXT[c.outcome] ?? c.outcome}${c.note ? ` (${redactText(c.note, 300)})` : ""}`,
          c.outcome === "skipped" ? "Skipped" : c.passed ? "Pass" : "Fail",
        ])
      ),
      "technical"
    ),
  ]);
};

const HEADER_COLUMNS: { key: string; label: string }[] = [
  { key: "strict-transport-security", label: "HSTS" },
  { key: "content-security-policy", label: "Content-Security-Policy" },
  { key: "x-frame-options", label: "Frame protection" },
  { key: "x-content-type-options", label: "No-sniff" },
  { key: "referrer-policy", label: "Referrer policy" },
  { key: "permissions-policy", label: "Permissions policy" },
];

const GRADE_TEXT: Record<string, string> = { ok: "OK", missing: "Missing", weak: "Weak", "n/a": "n/a" };

/** The backend grade when the action recorded one, else the same judgement made here. */
function headerGrade(page: HeaderCheckPage, key: string): string {
  const g = page.grades?.[key];
  if (g) return GRADE_TEXT[g] ?? String(g);
  const h = page.headers ?? {};
  const v = h[key];
  switch (key) {
    case "strict-transport-security":
      return !page.https ? "n/a" : v ? "OK" : "Missing";
    case "content-security-policy":
      return !v ? "Missing" : cspWeaknesses(v).length ? "Weak" : "OK";
    case "x-frame-options": {
      const xfo = v?.trim().toUpperCase();
      const csp = h["content-security-policy"];
      if (xfo === "DENY" || xfo === "SAMEORIGIN" || (csp && parseCsp(csp)["frame-ancestors"])) return "OK";
      return v ? "Weak" : "Missing";
    }
    case "x-content-type-options":
      return !v ? "Missing" : v.trim().toLowerCase() === "nosniff" ? "OK" : "Weak";
    default:
      return v ? "OK" : "Missing";
  }
}

const headersVisuals: VisualBuilder = (d: HeadersData) => {
  const pages = Array.isArray(d?.pages) ? d.pages : [];
  const cookies = new Map<string, { secure: boolean; httpOnly: boolean; sameSite: string | null; pages: number }>();
  for (const p of pages) {
    for (const c of p.cookies ?? []) {
      const prev = cookies.get(c.name);
      cookies.set(c.name, {
        secure: (prev?.secure ?? true) && c.secure,
        httpOnly: (prev?.httpOnly ?? true) && c.httpOnly,
        sameSite: prev ? (prev.sameSite && c.sameSite ? prev.sameSite : null) : c.sameSite,
        pages: (prev?.pages ?? 0) + 1,
      });
    }
  }
  return compact([
    table(
      "Security headers per page",
      ["Page", "HTTPS", ...HEADER_COLUMNS.map((c) => c.label)],
      pages.map((p) => [pathOf(redactText(p.url, 500)), p.https ? "OK" : "Missing", ...HEADER_COLUMNS.map((c) => headerGrade(p, c.key))])
    ),
    table(
      "Cookies (names and flags only)",
      ["Cookie", "Secure", "HttpOnly", "SameSite", "Pages"],
      Array.from(cookies.entries()).map(([name, c]) => [redactText(name, 100), c.secure ? "Yes" : "No", c.httpOnly ? "Yes" : "No", c.sameSite ?? "Not set", c.pages])
    ),
  ]);
};

const extractVisuals: VisualBuilder = (d: ExtractData, inputs) => {
  const pages = d?.pages && typeof d.pages === "object" ? Object.entries(d.pages) : [];
  return compact([
    table(
      "Forms found",
      ["Page", "Form", "Fields", "Required fields", "Submit button"],
      pages.flatMap(([pageId, p]) =>
        (p.forms ?? []).map((f) => [pageLabel(inputs, pageId, p.url), f.id, f.fields?.length ?? 0, (f.fields ?? []).filter((x) => x.required).length, f.submit?.label ?? "none"])
      ),
      "technical"
    ),
  ]);
};

const aiPlanVisuals: VisualBuilder = (d: AiPlanData, inputs) => {
  const pages = Array.isArray(d?.plan?.pages) ? d.plan.pages : [];
  return compact([
    table(
      "Suggested test cases per page",
      ["Page", "Components", "Test cases", "Problem"],
      pages.map((p) => [
        pageLabel(inputs, p.pageId, p.url),
        p.components?.length ?? 0,
        (p.components ?? []).reduce((a, c) => a + (c.testCases?.length ?? 0), 0),
        p.error ? redactText(p.error, 300) : "",
      ]),
      "technical"
    ),
  ]);
};

const exportSuiteVisuals: VisualBuilder = (d: SuiteData) =>
  compact([table("Exported spec files", ["File", "Tests"], (Array.isArray(d?.files) ? d.files : []).map((f) => [redactText(f.path, 300), f.tests]), "technical")]);

const runSuiteVisuals: VisualBuilder = (d: RunSuiteData, inputs) => {
  const records = Array.isArray(d?.records) ? d.records : [];
  return compact([
    table(
      "Failed tests",
      ["Test", "Error"],
      records.filter((r) => r.status === "failed").map((r) => [redactText(r.title, 300), redactText(r.error ?? "", 500)]),
      "technical"
    ),
    ...failureScreenshots(records, (r) => `Failed test: ${redactText(r.title, 200)} (${pageLabel(inputs, r.pageId, r.pageUrl)})`, "technical"),
  ]);
};

const VISUALS: Record<string, VisualBuilder> = {
  smoke: smokeVisuals,
  links: linksVisuals,
  "form-validation": formValidationVisuals,
  headers: headersVisuals,
  extract: extractVisuals,
  "ai-plan": aiPlanVisuals,
  "export-suite": exportSuiteVisuals,
  "run-suite": runSuiteVisuals,
};

export function buildSection(action: ActionState, result: ActionResultResponse | undefined, inputs: RunInputs): ReportSection {
  let visuals: ReportVisual[] = [];
  if (result && VISUALS[action.id]) {
    try {
      visuals = VISUALS[action.id](result.data, inputs);
    } catch {
      visuals = []; // malformed data never breaks the report
    }
  }
  return {
    actionId: action.id,
    label: action.label,
    category: actionCategory(action.id),
    status: action.status,
    method: catalogEntry(action.id)?.method ?? "",
    metrics: (result?.summary.metrics ?? []).map((m) => ({
      label: String(m.label),
      value: typeof m.value === "number" ? m.value : redactText(String(m.value), 300),
      ...(m.tone ? { tone: m.tone } : {}),
    })),
    ...(result?.summary.tests ? { tests: { ...result.summary.tests } } : {}),
    findings: groupFindings(result?.findings ?? []),
    visuals,
    ...(action.error ? { error: redactText(action.error, 1000) } : {}),
    ...(action.skipReason ? { skipReason: redactText(action.skipReason, 500) } : {}),
  };
}

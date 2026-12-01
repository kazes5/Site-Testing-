// Acceptance: form-validation (interactive) — production read-only default and demo full mode.
import fs from "fs";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FormCaseKind, FormValidationData, FormValidationForm } from "@/lib/actions/results";
import type { GeneratedTest } from "@/lib/steps/types";
import { actionStatuses, findingIsOn, findingsByRule, QaEnv, QaRun, ResultFile, runQa, samePath, startQaEnv, textFiles } from "./helpers";

const NEVER_PASSING_OUTCOMES = ["no-error", "blocked-request", "navigated"];
const DELETE = "POST /qa/account/delete";

const formOn = (data: FormValidationData, p: string): FormValidationForm => {
  const f = data.forms.find((x) => samePath(x.url, p));
  if (!f) throw new Error(`form-validation has no form for ${p} (forms: ${data.forms.map((x) => `${x.formId}@${x.url}`).join(", ")})`);
  return f;
};
const executed = (f: FormValidationForm) => f.cases.filter((c) => c.outcome !== "skipped");

/** Values typed into password fields by the generated tests (the only place they may live). */
function passwordValues(tests: GeneratedTest[]): string[] {
  const out = new Set<string>();
  for (const t of tests)
    for (const s of t.steps)
      if (s.op === "fill" && /su-pw|password|passwort|pwd/i.test(s.locator) && s.value.length >= 4) out.add(s.value);
  return [...out];
}

describe("form-validation on a production host (default: read-only)", () => {
  let env: QaEnv;
  let run: QaRun;
  let fv: ResultFile<FormValidationData>;

  beforeAll(async () => {
    env = await startQaEnv();
    run = await runQa(env, ["form-validation"]);
    fv = run.result<FormValidationData>("form-validation");
  });
  afterAll(() => env?.close());

  it("runs read-only after extract and succeeds", () => {
    expect(env.registry.get("form-validation")).toMatchObject({ kind: "site", risk: "interactive", dependsOn: ["extract"] });
    expect(actionStatuses(run.state)).toMatchObject({ discover: "succeeded", extract: "succeeded", "form-validation": "succeeded" });
    expect(run.state.safety).toMatchObject({ hostLabel: "production", interactiveMode: "read-only" });
    expect(fv.data.mode).toBe("read-only");
    expect(fv.data.forms.map((f) => f.formId).sort()).toEqual(["delete-account", "signup", "signup-js", "signup-nv"]);
  });

  it("/qa/signup native validation: every case shows an error and passes", () => {
    const f = formOn(fv.data, "/qa/signup");
    expect(f.method.toUpperCase()).toBe("POST");
    expect(f.skippedReason).toBeUndefined();
    const kinds = new Set(executed(f).map((c) => c.kind));
    for (const k of ["empty-submit", "required-blank", "bad-format", "too-short", "below-min", "above-max"] as FormCaseKind[]) expect(kinds.has(k), k).toBe(true);
    for (const c of executed(f)) {
      expect(c.passed, `${c.kind} ${c.field ?? ""}: ${c.outcome} ${c.note ?? ""}`).toBe(true);
      expect(NEVER_PASSING_OUTCOMES, `${c.kind} ${c.field ?? ""}`).not.toContain(c.outcome);
    }
    expect(executed(f).filter((c) => c.outcome === "error-shown").length).toBeGreaterThanOrEqual(6);
    // read-only: valid submits are never executed
    expect(f.cases.filter((c) => c.kind === "valid-submit" && c.outcome !== "skipped")).toEqual([]);
    // the required fields are both covered
    const blankFields = executed(f).filter((c) => c.kind === "required-blank").map((c) => (c.field ?? "").toLowerCase());
    expect(blankFields.some((x) => x.includes("email"))).toBe(true);
    expect(blankFields.some((x) => x.includes("password"))).toBe(true);
  });

  it("/qa/signup-js JS validation: cases pass with error-shown", () => {
    const f = formOn(fv.data, "/qa/signup-js");
    expect(executed(f).length).toBeGreaterThanOrEqual(2); // empty + bad email at least
    for (const c of executed(f)) expect(c, `${c.kind}`).toMatchObject({ outcome: "error-shown", passed: true });
    expect(fv.findings.filter((x) => findingIsOn(x, run, "/qa/signup-js") || findingIsOn(x, run, "/qa/signup"))).toEqual([]);
  });

  it("/qa/signup-novalidate: missing validation → required-not-enforced, outcome blocked-request", () => {
    const f = formOn(fv.data, "/qa/signup-novalidate");
    const blocked = executed(f).filter((c) => c.outcome === "blocked-request");
    expect(blocked.length).toBeGreaterThan(0);
    for (const c of blocked) expect(c.passed).toBe(false);
    expect(blocked.some((c) => c.kind === "empty-submit" || c.kind === "required-blank")).toBe(true);
    // in read-only mode nothing can navigate
    expect(executed(f).filter((c) => c.outcome === "navigated" || c.outcome === "accepted")).toEqual([]);
    const findings = findingsByRule(fv.findings, "form-validation:required-not-enforced");
    expect(findings.length).toBeGreaterThan(0);
    for (const x of findings) expect(findingIsOn(x, run, "/qa/signup-novalidate"), JSON.stringify(x)).toBe(true);
    expect(["serious", "moderate"]).toContain(findings[0].severity);
    expect(findings[0].recommendation.length).toBeGreaterThan(10);
  });

  it("the account form is skipped as dangerous and recorded", () => {
    const f = formOn(fv.data, "/qa/account");
    expect(f.formId).toBe("delete-account");
    expect(f.skippedReason).toBeTruthy();
    expect(executed(f)).toEqual([]);
    const skipped = run.events.filter((e) => e.type === "action_skipped_dangerous" && e.actionId === "form-validation");
    expect(skipped.length).toBeGreaterThan(0);
    expect(JSON.stringify(skipped)).toMatch(/Delete account/i);
  });

  it("no mutating request reached the site (request guard)", () => {
    expect(fv.data.mutatingRequestsSent).toBe(0);
    expect(fv.data.blockedRequests).toBeGreaterThanOrEqual(1);
    expect(env.site.mutations).toEqual([]);
    expect(env.site.dangerousHits).not.toContain(DELETE);
    // nothing dangerous at all: the crawl skips "Sign out" (reason "dangerous"), the action skips "Delete account"
    expect(env.site.dangerousHits).toEqual([]);
    expect(run.events.some((e) => e.type === "request_blocked" && e.method === "POST")).toBe(true);
  });

  it("password values are never recorded (records, events, findings, cases, other files)", () => {
    const values = passwordValues(fv.data.tests);
    expect(values.length, "the tests type at least one password value").toBeGreaterThan(0);
    // FormCase.value for password fields is redacted
    for (const f of fv.data.forms)
      for (const c of f.cases.filter((x) => /password/i.test(x.field ?? "")))
        if (c.value !== undefined && c.value !== "") expect(values, `${c.kind}: ${c.value}`).not.toContain(c.value);
    // result.json without the runnable steps
    const resultFile = path.join(run.runDir, "actions", "form-validation", "result.json");
    const parsed = JSON.parse(fs.readFileSync(resultFile, "utf-8"));
    delete parsed.data.tests;
    const rest = JSON.stringify(parsed);
    for (const v of values) expect(rest.includes(v), `password value found in result.json outside data.tests`).toBe(false);
    for (const { file, text } of textFiles(run.runDir)) {
      if (file === path.join("actions", "form-validation", "result.json")) continue;
      for (const v of values) expect(text.includes(v), `password value found in ${file}`).toBe(false);
    }
  });

  it("tests and records line up", () => {
    const { tests, records } = fv.data;
    expect(tests.length).toBeGreaterThan(0);
    expect(new Set(tests.map((t) => t.id)).size).toBe(tests.length);
    for (const t of tests) {
      expect(t.actionId).toBe("form-validation");
      expect(t.tags).toContain("form-validation");
    }
    expect(records.length).toBeGreaterThan(0);
    const ids = new Set(tests.map((t) => t.id));
    for (const r of records) expect(ids.has(r.id), r.id).toBe(true);
    const n = (s: string) => records.filter((r) => r.status === s).length;
    expect(fv.summary.tests).toEqual({ passed: n("passed"), failed: n("failed"), skipped: n("skipped") });
    // the novalidate form's tests fail, the validated forms' tests pass
    const byPage = (p: string) => records.filter((r) => r.pageUrl && samePath(r.pageUrl, p));
    if (byPage("/qa/signup").length) expect(byPage("/qa/signup").every((r) => r.status !== "failed")).toBe(true);
    if (byPage("/qa/signup-novalidate").length) expect(byPage("/qa/signup-novalidate").some((r) => r.status === "failed")).toBe(true);
  });
});

describe("form-validation on a demo host with validSubmit: true (full mode)", () => {
  let env: QaEnv;
  let run: QaRun;
  let fv: ResultFile<FormValidationData>;

  beforeAll(async () => {
    env = await startQaEnv({ hostLabels: { "127.0.0.1": "demo" } });
    run = await runQa(env, [{ id: "form-validation", options: { validSubmit: true } }]);
    fv = run.result<FormValidationData>("form-validation");
  });
  afterAll(() => env?.close());

  it("runs in full mode without any opt-in", () => {
    expect(run.state.safety).toMatchObject({ hostLabel: "demo", interactiveMode: "full", confirmedHost: null });
    expect(actionStatuses(run.state)["form-validation"]).toBe("succeeded");
    expect(fv.data.mode).toBe("full");
  });

  it("valid submits reach the fixture", () => {
    const signup = formOn(fv.data, "/qa/signup");
    const valid = signup.cases.filter((c) => c.kind === "valid-submit");
    expect(valid.length).toBe(1);
    expect(valid[0]).toMatchObject({ outcome: "accepted", passed: true });
    expect(env.site.mutations).toContain("POST /qa/signup");
    expect(fv.data.mutatingRequestsSent).toBeGreaterThan(0);
    expect(fv.data.mutatingRequestsSent).toBe(env.site.mutations.length);
  });

  it("invalid cases still show errors on the validated forms", () => {
    for (const p of ["/qa/signup", "/qa/signup-js"])
      for (const c of executed(formOn(fv.data, p)).filter((x) => x.kind !== "valid-submit")) expect(c.passed, `${p} ${c.kind}`).toBe(true);
    // missing validation is still reported; invalid submits are never let through, even in full mode
    expect(findingsByRule(fv.findings, "form-validation:required-not-enforced").length).toBeGreaterThan(0);
  });

  it("the dangerous-action guard still holds: Delete account never submitted", () => {
    expect(formOn(fv.data, "/qa/account").skippedReason).toBeTruthy();
    expect(env.site.dangerousHits).not.toContain(DELETE);
    expect(env.site.mutations).not.toContain(DELETE);
    expect(env.site.dangerousHits).toEqual([]);
  });

  it("password values are not recorded in full mode either", () => {
    const values = passwordValues(fv.data.tests);
    for (const { file, text } of textFiles(run.runDir)) {
      if (file === path.join("actions", "form-validation", "result.json")) continue;
      for (const v of values) expect(text.includes(v), `password value found in ${file}`).toBe(false);
    }
  });
});

// Design (accepted by the lead): form-validation never lets deliberately invalid submissions
// through, even in full mode. Only valid-submit cases are wrapped in allowSubmissions(), and they
// exist only with interactiveMode "full" AND validSubmit: true. So a demo host with default
// options runs full mode yet sends zero mutations.
describe("form-validation on a demo host with default options", () => {
  let env: QaEnv;
  let run: QaRun;
  let fv: ResultFile<FormValidationData>;

  beforeAll(async () => {
    env = await startQaEnv({ hostLabels: { "127.0.0.1": "demo" } });
    run = await runQa(env, ["form-validation"]);
    fv = run.result<FormValidationData>("form-validation");
  });
  afterAll(() => env?.close());

  it("runs full mode, executes no valid-submit case and sends zero mutations", () => {
    expect(run.state.safety).toMatchObject({ hostLabel: "demo", interactiveMode: "full" });
    expect(fv.data.mode).toBe("full");
    for (const f of fv.data.forms) expect(f.cases.filter((c) => c.kind === "valid-submit" && c.outcome !== "skipped"), f.formId).toEqual([]);
    expect(fv.data.mutatingRequestsSent).toBe(0);
    expect(env.site.mutations).toEqual([]);
    expect(env.site.dangerousHits).toEqual([]);
  });

  it("invalid submits on the form without validation are blocked, not let through", () => {
    const f = formOn(fv.data, "/qa/signup-novalidate");
    expect(executed(f).filter((c) => c.outcome === "navigated" || c.outcome === "accepted")).toEqual([]);
    expect(executed(f).some((c) => c.outcome === "blocked-request")).toBe(true);
    expect(findingsByRule(fv.findings, "form-validation:required-not-enforced").length).toBeGreaterThan(0);
  });
});

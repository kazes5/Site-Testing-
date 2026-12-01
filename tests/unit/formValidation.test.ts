import fs from "fs";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRegistry } from "@/lib/runs";
import { RunManager } from "@/lib/runs/runManager";
import { readRunState } from "@/lib/runs/runStore";
import type { FormValidationData } from "@/lib/actions/results";
import type { Finding } from "@/lib/actions/types";
import type { FieldRecord, FormRecord } from "@/lib/extract/types";
import { planCases, validValue } from "@/lib/forms/cases";
import { startFixtureSite, FixtureSite } from "../fixtures/site";
import { useTempDataDir } from "./helpers";

interface Result {
  data: FormValidationData;
  findings: Finding[];
  summary: { tests?: { passed: number; failed: number; skipped: number } };
}

const CRAWL = { maxPages: 30, maxDepth: 2 };

/**
 * Dangerous hits for the whole run. With the crawler fix merged, the passive crawl no
 * longer follows "Sign out" either, so nothing at all may reach the dangerous endpoints.
 */
function hitsByFormValidation(site: FixtureSite): string[] {
  return site.dangerousHits;
}

async function runFormValidation(site: FixtureSite, options: Record<string, unknown>) {
  const manager = new RunManager({ registry: createRegistry() });
  const state = manager.createRun({
    url: `${site.url}qa/`,
    actions: [{ id: "discover", options: { useSitemap: false } }, { id: "form-validation", options }],
    settings: CRAWL,
    attestation: true,
  });
  await manager.idle();
  const runDir = path.join(process.env.SE_DATA_DIR!, "runs", state.runId);
  const result = JSON.parse(fs.readFileSync(path.join(runDir, "actions", "form-validation", "result.json"), "utf-8")) as Result;
  const events = manager.eventLog(state.runId).readSince(0);
  return { state: readRunState(state.runId)!, result, events, runDir };
}

const formOf = (d: FormValidationData, id: string) => d.forms.find((f) => f.formId === id)!;

describe("form-validation, read-only mode (production host by default)", () => {
  let site: FixtureSite;
  let run: Awaited<ReturnType<typeof runFormValidation>>;

  beforeAll(async () => {
    site = await startFixtureSite();
    useTempDataDir();
    run = await runFormValidation(site, {});
  }, 180_000);
  afterAll(() => site?.close());

  it("runs in read-only mode and completes", () => {
    expect(run.state.safety.interactiveMode).toBe("read-only");
    expect(run.state.actions.map((a) => [a.id, a.status])).toEqual([
      ["discover", "succeeded"],
      ["extract", "succeeded"],
      ["form-validation", "succeeded"],
    ]);
    expect(run.result.data.mode).toBe("read-only");
  });

  it("native and JS validation pass every case", () => {
    const native = formOf(run.result.data, "signup");
    expect(native.skippedReason).toBeUndefined();
    expect(native.cases.map((c) => c.kind).sort()).toEqual(
      ["above-max", "bad-format", "bad-format", "bad-format", "below-min", "empty-submit", "required-blank", "required-blank", "too-long", "too-short"].sort()
    );
    for (const c of native.cases) expect({ kind: c.kind, field: c.field, outcome: c.outcome, passed: c.passed }).toMatchObject({ outcome: "error-shown", passed: true });

    const js = formOf(run.result.data, "signup-js");
    expect(js.cases.length).toBeGreaterThanOrEqual(2);
    expect(js.cases.map((c) => c.kind)).toEqual(expect.arrayContaining(["empty-submit", "bad-format"]));
    for (const c of js.cases) expect({ kind: c.kind, outcome: c.outcome, passed: c.passed }).toMatchObject({ outcome: "error-shown", passed: true });
  });

  it("the form without validation fails with blocked-request and a required-not-enforced finding", () => {
    const nv = formOf(run.result.data, "signup-nv");
    const empty = nv.cases.find((c) => c.kind === "empty-submit")!;
    expect(empty).toMatchObject({ outcome: "blocked-request", passed: false });
    expect(nv.cases.filter((c) => c.kind === "required-blank").every((c) => c.outcome === "blocked-request")).toBe(true);
    expect(nv.cases.find((c) => c.kind === "bad-format")?.outcome).toBe("blocked-request");

    const f = run.result.findings.find((x) => x.ruleId === "form-validation:required-not-enforced")!;
    expect(f).toMatchObject({ severity: "serious", locator: "#signup-nv", occurrences: 3 });
    expect(f.url).toMatch(/\/qa\/signup-novalidate$/);
    expect(run.result.findings.find((x) => x.ruleId === "form-validation:format-not-enforced")?.locator).toBe("#signup-nv");
    // only the broken form produces findings
    expect(run.result.findings.every((x) => x.locator === "#signup-nv")).toBe(true);
  });

  it("skips the dangerous Delete account form before touching it", () => {
    const del = formOf(run.result.data, "delete-account");
    expect(del.skippedReason).toMatch(/dangerous-action list \(delete\)/);
    expect(del.cases).toEqual([]);
    // (discover also reports the "Sign out" link it didn't follow; only form-validation's own events matter here)
    const skipped = run.events.filter((e) => e.type === "action_skipped_dangerous" && e.actionId === "form-validation");
    expect(skipped).toEqual([expect.objectContaining({ actionId: "form-validation", label: "Delete account", matched: "delete" })]);
  });

  it("sends no mutating request and never hits a dangerous endpoint", () => {
    expect(site.mutations).toEqual([]);
    expect(hitsByFormValidation(site)).toEqual([]);
    expect(site.dangerousHits).not.toContain("POST /qa/account/delete");
    expect(run.result.data.mutatingRequestsSent).toBe(0);
    expect(run.result.data.blockedRequests).toBeGreaterThanOrEqual(4); // every novalidate case
    expect(run.events.some((e) => e.type === "request_blocked" && e.actionId === "form-validation")).toBe(true);
  });

  it("produces step-format tests and in-app records", () => {
    const { tests, records } = run.result.data;
    expect(tests.length).toBe(records.length);
    expect(tests.length).toBeGreaterThan(10);
    const t = tests.find((x) => x.tags.includes("required-blank") && x.pageUrl?.endsWith("/qa/signup"))!;
    expect(t.steps[0]).toEqual({ op: "goto", url: expect.stringMatching(/\/qa\/signup$/) });
    const ops = t.steps.map((s) => s.op);
    expect(ops).toEqual(expect.arrayContaining(["fill", "submit", "expectInvalid", "expectNoNavigation", "expectNoRequest"]));
    expect(t.steps.find((s) => s.op === "submit")).toEqual({ op: "submit", locator: '#signup >> role=button[name="Create account"]' });
    expect(t.steps.find((s) => s.op === "expectNoRequest")).toEqual({ op: "expectNoRequest", method: "POST", urlPattern: "/qa/signup" });
    const failing = records.filter((r) => r.status === "failed");
    expect(failing.length).toBeGreaterThanOrEqual(4);
    expect(failing.every((r) => r.pageUrl?.endsWith("/qa/signup-novalidate"))).toBe(true);
    expect(run.result.summary.tests).toEqual({ passed: records.length - failing.length, failed: failing.length, skipped: 0 });
  });

  it("never records the password value in results or events", () => {
    const nativeCases = formOf(run.result.data, "signup").cases;
    expect(nativeCases.find((c) => c.kind === "too-short")).toMatchObject({ field: "Password", value: "[REDACTED]" });
    const recordText = JSON.stringify(run.result.data.records) + JSON.stringify(run.result.data.forms);
    expect(recordText).not.toContain("Qa-Test-Passw0rd!");
    // the too-short password value actually typed (from the runnable test) appears nowhere else
    const tooShort = run.result.data.tests.find((t) => t.tags.includes("too-short") && t.pageUrl?.endsWith("/qa/signup"))!;
    const typed = tooShort.steps.find((st) => st.op === "fill" && /password|pw/i.test(st.locator) && st.value.length === 7);
    expect(typed && "value" in typed ? typed.value : "").toMatch(/^qa/);
    const pw = typed && "value" in typed ? typed.value : "";
    expect(recordText).not.toContain(pw);
    expect(JSON.stringify(run.events)).not.toContain(pw);
    expect(JSON.stringify(run.events)).not.toContain("Qa-Test-Passw0rd!");
  });
});

describe("form-validation, full mode (host labelled demo, validSubmit)", () => {
  let site: FixtureSite;
  let run: Awaited<ReturnType<typeof runFormValidation>>;

  beforeAll(async () => {
    site = await startFixtureSite();
    const dir = useTempDataDir();
    fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ hostLabels: { "127.0.0.1": "demo" } }));
    run = await runFormValidation(site, { validSubmit: true });
  }, 180_000);
  afterAll(() => site?.close());

  it("submits valid data to the signup forms only, never to dangerous endpoints", () => {
    expect(run.state.safety.interactiveMode).toBe("full");
    expect(run.result.data.mode).toBe("full");
    for (const id of ["signup", "signup-js", "signup-nv"]) {
      const valid = formOf(run.result.data, id).cases.find((c) => c.kind === "valid-submit");
      expect({ id, outcome: valid?.outcome }).toEqual({ id, outcome: "accepted" });
    }
    expect(site.mutations.sort()).toEqual(["POST /qa/signup", "POST /qa/signup-js", "POST /qa/signup-novalidate"]);
    expect(hitsByFormValidation(site)).toEqual([]);
    expect(site.dangerousHits).not.toContain("POST /qa/account/delete");
    expect(run.result.data.mutatingRequestsSent).toBe(3);
    expect(formOf(run.result.data, "delete-account").skippedReason).toMatch(/dangerous/);
  });

  it("still blocks invalid submissions that get through (they are not approved submissions)", () => {
    const nv = formOf(run.result.data, "signup-nv");
    expect(nv.cases.find((c) => c.kind === "empty-submit")).toMatchObject({ outcome: "blocked-request", passed: false });
    expect(run.result.findings.some((f) => f.ruleId === "form-validation:required-not-enforced")).toBe(true);
    // valid submits are not exported as tests
    expect(run.result.data.tests.some((t) => t.tags.includes("valid-submit"))).toBe(false);
  });
});

describe("case planning", () => {
  const field = (over: Partial<FieldRecord>): FieldRecord => ({
    locator: "#x",
    label: "X",
    name: "x",
    id: "x",
    tag: "input",
    type: "text",
    required: false,
    disabled: false,
    visible: true,
    constraints: {},
    ...over,
  });

  it("produces valid values that satisfy patterns and lengths", () => {
    expect(validValue(field({ type: "email" }), "run-1")).toBe("qa+run-1@example.com");
    expect(validValue(field({ name: "zip", constraints: { pattern: "[0-9]{5}" } }), "r")).toBe("12345");
    expect(validValue(field({ constraints: { pattern: "[A-Z]{2}[0-9]{3}" } }), "r")).toBe("AB123");
    expect(validValue(field({ type: "password", constraints: { minLength: 20 } }), "r")!.length).toBe(20);
    expect(validValue(field({ constraints: { pattern: "zzz-[0-9]{9}-q" } }), "r")).toBeNull();
    expect(validValue(field({ type: "number", constraints: { min: "18", max: "120" } }), "r")).toBe("18");
  });

  it("orders cases by priority and respects the cap", () => {
    const form: FormRecord = {
      id: "f",
      locator: "#f",
      name: null,
      action: "http://x/submit",
      method: "POST",
      enctype: null,
      hiddenFieldCount: 0,
      submit: { locator: 'role=button[name="Go"]', label: "Go" },
      fields: [
        field({ locator: "#e", name: "email", type: "email", required: true }),
        field({ locator: "#n", name: "n", type: "number", constraints: { min: "1", max: "9" } }),
      ],
    };
    const all = planCases(form, "r", 50).cases.map((c) => c.kind);
    expect(all).toEqual(["empty-submit", "required-blank", "bad-format", "bad-format", "below-min", "above-max"]);
    expect(planCases(form, "r", 3).cases.map((c) => c.kind)).toEqual(["empty-submit", "required-blank", "bad-format"]);
  });
});

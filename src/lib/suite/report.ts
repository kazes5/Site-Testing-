// Maps Playwright's JSON report back onto Site Explorer test records (via the manifest the
// compiler writes and the se-test-id annotation / @tag on every compiled test).
import path from "path";
import type { StepResult, TestRecord } from "../steps/types";
import type { SuiteManifest } from "../steps/compiler";
import { resolveInside } from "../runs/paths";

const HOOK_TITLES = new Set(["Before Hooks", "After Hooks", "Worker Cleanup"]);

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*m/g, "");
}

interface PwStep {
  title: string;
  duration?: number;
  error?: { message?: string };
  steps?: PwStep[];
}
interface PwResult {
  status?: string;
  duration?: number;
  error?: { message?: string };
  errors?: { message?: string }[];
  steps?: PwStep[];
  attachments?: { name: string; path?: string; contentType?: string }[];
}
interface PwTest {
  annotations?: { type: string; description?: string }[];
  results?: PwResult[];
  status?: string;
}
interface PwSpec {
  title: string;
  ok?: boolean;
  tags?: string[];
  tests?: PwTest[];
}
interface PwSuite {
  file?: string;
  specs?: PwSpec[];
  suites?: PwSuite[];
}
export interface PwReport {
  suites?: PwSuite[];
  errors?: { message?: string }[];
  stats?: { duration?: number; expected?: number; unexpected?: number; skipped?: number; flaky?: number };
}

function firstMessage(r: PwResult | undefined): string | undefined {
  const msg = r?.error?.message ?? r?.errors?.[0]?.message;
  return msg ? stripAnsi(msg).trim() : undefined;
}

function toStatus(s: string | undefined): TestRecord["status"] {
  if (s === "passed") return "passed";
  if (s === "skipped") return "skipped";
  return "failed"; // failed, timedOut, interrupted
}

function relInsideRun(runDir: string, abs: string | undefined): string | undefined {
  if (!abs) return undefined;
  const rel = path.relative(runDir, abs);
  return resolveInside(runDir, rel) ? rel.split(path.sep).join("/") : undefined;
}

/** Test records in manifest order; tests missing from the report are marked skipped. */
export function recordsFromReport(report: PwReport, manifest: SuiteManifest, runDir: string): TestRecord[] {
  const byId = new Map(manifest.tests.map((t) => [t.id, t]));
  const byTag = new Map(manifest.tests.map((t) => [t.tag.replace(/^@/, ""), t]));
  const found = new Map<string, TestRecord>();

  const visit = (suite: PwSuite) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const annotated = test.annotations?.find((a) => a.type === "se-test-id")?.description;
        const tagged = (spec.tags ?? []).map((t) => t.replace(/^@/, "")).find((t) => byTag.has(t));
        const meta = (annotated && byId.get(annotated)) || (tagged ? byTag.get(tagged) : undefined);
        if (!meta) continue;
        const results = test.results ?? [];
        const last = results[results.length - 1];
        const status = toStatus(last?.status ?? (spec.ok ? "passed" : "failed"));
        const pwSteps = (last?.steps ?? []).filter((s) => !HOOK_TITLES.has(s.title));

        const steps: StepResult[] = meta.steps.map((s, index) => {
          const pw = pwSteps[index];
          if (!pw) return { index, op: s.op, title: s.title, status: "skipped", durationMs: 0 };
          const error = pw.error?.message ? stripAnsi(pw.error.message).trim() : undefined;
          return { index, op: s.op, title: s.title, status: error ? "failed" : "passed", durationMs: pw.duration ?? 0, ...(error ? { error } : {}) };
        });
        // A failure outside any step (hook, timeout) still fails the record.
        const error = steps.find((s) => s.status === "failed")?.error ?? (status === "failed" ? firstMessage(last) : undefined);
        const shot = (last?.attachments ?? []).find((a) => a.name === "screenshot" && a.path);
        const screenshot = status === "failed" ? relInsideRun(runDir, shot?.path) : undefined;

        found.set(meta.id, {
          id: meta.id,
          actionId: meta.actionId,
          title: meta.title,
          ...(meta.pageId ? { pageId: meta.pageId } : {}),
          ...(meta.pageUrl ? { pageUrl: meta.pageUrl } : {}),
          status,
          durationMs: last?.duration ?? 0,
          steps,
          ...(error ? { error } : {}),
          ...(screenshot ? { screenshot } : {}),
        });
      }
    }
    for (const child of suite.suites ?? []) visit(child);
  };
  for (const s of report.suites ?? []) visit(s);

  return manifest.tests.map(
    (t) =>
      found.get(t.id) ?? {
        id: t.id,
        actionId: t.actionId,
        title: t.title,
        ...(t.pageId ? { pageId: t.pageId } : {}),
        ...(t.pageUrl ? { pageUrl: t.pageUrl } : {}),
        status: "skipped" as const,
        durationMs: 0,
        steps: t.steps.map((s, index) => ({ index, op: s.op, title: s.title, status: "skipped" as const, durationMs: 0 })),
        error: "Not reported by Playwright",
      }
  );
}

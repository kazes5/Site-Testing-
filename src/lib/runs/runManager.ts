import crypto from "crypto";
import fs from "fs";
import path from "path";
import { chromium } from "playwright";
import { z } from "zod";
import { ActionRegistry, ActionResolutionError } from "../actions/registry";
import {
  ActionContext,
  ActionDefinition,
  ActionSummary,
  Finding,
  FindingInput,
  PageCollector,
  PageContext,
  SEVERITIES,
  Severity,
} from "../actions/types";
import { evaluateRunSafety } from "../safety/gate";
import { DangerousActionGuard } from "../safety/guard";
import { loadSettings } from "../safety/settings";
import { EventLog } from "./eventLog";
import { newRunId, runDir } from "./paths";
import { eventsPath, listRunStates, readRunState, writeRunState } from "./runStore";
import {
  ActionState,
  ActionStatus,
  DEFAULT_RUN_SETTINGS,
  RunEventPayload,
  RunRequest,
  RunState,
  RunStatus,
} from "./types";

const RunRequestSchema = z.object({
  url: z.string().url(),
  actions: z.array(z.object({ id: z.string().min(1), options: z.unknown().optional() })).min(1),
  settings: z
    .object({
      headless: z.boolean(),
      maxPages: z.number().int().min(1).max(1000),
      maxDepth: z.number().int().min(0).max(10),
      includePatterns: z.array(z.string()),
      excludePatterns: z.array(z.string()),
      delayMs: z.number().int().min(0).max(10_000),
      respectRobots: z.boolean(),
      authProfile: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).nullable(),
    })
    .partial()
    .optional(),
  attestation: z.boolean(),
  optIns: z.object({ formSubmissions: z.boolean(), intrusive: z.boolean() }).partial().optional(),
  confirmHost: z.string().optional(),
});

/** Thrown by createRun when the request is invalid or the safety gate refuses it (→ HTTP 400). */
export class RunRequestError extends Error {
  constructor(public readonly errors: string[]) {
    super(errors.join("; "));
    this.name = "RunRequestError";
  }
}

/** Next.js bundles each route separately, so `instanceof` can fail across bundles — check the shape. */
export function isRunRequestError(err: unknown): err is RunRequestError {
  return !!err && typeof err === "object" && (err as Error).name === "RunRequestError" && Array.isArray((err as RunRequestError).errors);
}

class CancelledError extends Error {
  constructor() {
    super("Run cancelled");
  }
}

const TERMINAL: RunStatus[] = ["completed", "completed_with_errors", "failed", "cancelled", "interrupted"];
const FINISHED_ACTION: ActionStatus[] = ["succeeded", "failed", "skipped", "cancelled"];

function findingId(actionId: string, f: FindingInput): string {
  return crypto
    .createHash("sha1")
    .update([actionId, f.ruleId, f.url ?? "", f.locator ?? ""].join("|"))
    .digest("hex")
    .slice(0, 16);
}

function emptyCounts(): Record<Severity, number> {
  return Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<Severity, number>;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface ActiveRun {
  state: RunState;
  log: EventLog;
  controller: AbortController;
  waiters: Map<string, { resolve(v: unknown): void; reject(e: unknown): void }>;
  findings: Map<string, Finding[]>;
}

export interface RunManagerOptions {
  registry: ActionRegistry;
  /** Override for tests; production uses Playwright's Chromium. */
  launchBrowser?: (headless: boolean) => ReturnType<typeof chromium.launch>;
  /**
   * Mark runs left running by a previous process as interrupted (default true). The CLI
   * turns this off: it shares data/ with a possibly running web server, whose active run
   * must not be marked interrupted just because another process started.
   */
  recoverInterrupted?: boolean;
  /**
   * Called once a run reaches a terminal status (completed, completed_with_errors,
   * cancelled, failed), e.g. to build the report. Errors are logged on the run, never thrown.
   */
  onRunFinished?: (state: RunState) => Promise<void> | void;
}

/**
 * Owns every run's lifecycle: validation + safety gate, a FIFO queue with one active run at
 * a time (local single-user tool), sequential action execution in dependency order, cancel,
 * gate input, resume, and recovery after a server restart. All state goes to run.json and
 * events.ndjson so the UI can detach and re-attach at any time.
 */
export class RunManager {
  private readonly registry: ActionRegistry;
  private readonly launch: (headless: boolean) => ReturnType<typeof chromium.launch>;
  private queue: string[] = [];
  private active: ActiveRun | null = null;
  private logs = new Map<string, EventLog>();
  private pumping: Promise<void> | null = null;
  private readonly onRunFinished?: (state: RunState) => Promise<void> | void;

  constructor(opts: RunManagerOptions) {
    this.registry = opts.registry;
    this.launch = opts.launchBrowser ?? ((headless) => chromium.launch({ headless }));
    this.onRunFinished = opts.onRunFinished;
    if (opts.recoverInterrupted !== false) this.recoverInterrupted();
  }

  // ---------- public API ----------

  createRun(request: RunRequest): RunState {
    const parsed = RunRequestSchema.safeParse(request);
    if (!parsed.success) {
      throw new RunRequestError(parsed.error.issues.map((i) => `${i.path.join(".") || "request"}: ${i.message}`));
    }
    const req = parsed.data;

    let resolved;
    try {
      resolved = this.registry.resolve(req.actions.map((a) => a.id));
    } catch (err) {
      if (err instanceof ActionResolutionError) throw new RunRequestError([err.message]);
      throw err;
    }

    const unavailable = resolved.order
      .map((d) => ({ d, a: d.isAvailable?.() ?? { available: true } }))
      .filter((x) => !x.a.available)
      .map((x) => `${x.d.label} is not available: ${x.a.reason ?? "unknown reason"}`);
    if (unavailable.length) throw new RunRequestError(unavailable);

    const settings = loadSettings();
    const gate = evaluateRunSafety({
      url: req.url,
      actions: resolved.order.map((d) => ({ id: d.id, label: d.label, risk: d.risk })),
      attestation: req.attestation,
      optIns: req.optIns,
      confirmHost: req.confirmHost,
      settings,
    });
    if (!gate.ok) throw new RunRequestError(gate.errors);

    const rawOptions = new Map(req.actions.map((a) => [a.id, a.options]));
    const optionErrors: string[] = [];
    const actions: ActionState[] = resolved.order.map((def) => {
      let options: unknown = def.defaultOptions;
      try {
        options = this.parseOptions(def, rawOptions.get(def.id));
      } catch (err) {
        optionErrors.push(`${def.id}: ${errorMessage(err)}`);
      }
      return {
        id: def.id,
        label: def.label,
        kind: def.kind,
        risk: def.risk,
        autoIncluded: resolved.autoIncluded.has(def.id),
        options,
        status: "pending",
      };
    });
    if (optionErrors.length) throw new RunRequestError(optionErrors);

    const state: RunState = {
      version: 2,
      runId: newRunId(),
      url: req.url,
      createdAt: new Date().toISOString(),
      status: "queued",
      settings: { ...DEFAULT_RUN_SETTINGS, ...req.settings },
      safety: gate.decision,
      actions,
    };
    fs.mkdirSync(runDir(state.runId), { recursive: true });
    writeRunState(state);
    this.eventLog(state.runId).append({ type: "run_status", status: "queued" });
    this.enqueue(state.runId);
    return state;
  }

  get actionRegistry(): ActionRegistry {
    return this.registry;
  }

  /** Deletes a finished run's folder. Queued, running and waiting runs must be cancelled first. */
  deleteRun(runId: string): boolean {
    const state = readRunState(runId);
    if (!state) return false;
    if (!TERMINAL.includes(state.status) || this.active?.state.runId === runId || this.queue.includes(runId)) {
      throw new RunRequestError([`Run ${runId} is ${state.status}; cancel it before deleting`]);
    }
    this.logs.delete(runId);
    fs.rmSync(runDir(runId), { recursive: true, force: true });
    return true;
  }

  getRun(runId: string): RunState | null {
    if (this.active?.state.runId === runId) return this.active.state;
    return readRunState(runId);
  }

  listRuns(): RunState[] {
    return listRunStates().map((s) => (this.active?.state.runId === s.runId ? this.active.state : s));
  }

  /** Shared per-run log, so SSE subscribers see live events from the executing run. */
  eventLog(runId: string): EventLog {
    let log = this.logs.get(runId);
    if (!log) {
      log = new EventLog(eventsPath(runId));
      this.logs.set(runId, log);
    }
    return log;
  }

  cancel(runId: string): boolean {
    if (this.active?.state.runId === runId) {
      this.active.controller.abort();
      for (const w of this.active.waiters.values()) w.reject(new CancelledError());
      this.active.waiters.clear();
      return true;
    }
    const idx = this.queue.indexOf(runId);
    if (idx >= 0) {
      this.queue.splice(idx, 1);
      const state = readRunState(runId);
      if (state) {
        for (const a of state.actions) if (!FINISHED_ACTION.includes(a.status)) a.status = "cancelled";
        this.setRunStatus(state, "cancelled");
      }
      return true;
    }
    return false;
  }

  /** Resolves a gate action's waitForInput(). Returns false if nothing is waiting. */
  submitInput(runId: string, actionId: string, data: unknown): boolean {
    const waiter = this.active?.state.runId === runId ? this.active.waiters.get(actionId) : undefined;
    if (!waiter) return false;
    this.active!.waiters.delete(actionId);
    waiter.resolve(data);
    return true;
  }

  /** Re-queues an interrupted/failed/cancelled run from its first unfinished action. */
  resume(runId: string): RunState {
    const state = readRunState(runId);
    if (!state) throw new RunRequestError([`Run ${runId} not found`]);
    if (!TERMINAL.includes(state.status) || state.status === "completed") {
      throw new RunRequestError([`Run ${runId} is ${state.status} and cannot be resumed`]);
    }
    for (const a of state.actions) {
      if (a.status !== "succeeded") {
        a.status = "pending";
        delete a.error;
        delete a.skipReason;
        delete a.progress;
      }
    }
    delete state.error;
    delete state.finishedAt;
    this.setRunStatus(state, "queued");
    this.enqueue(runId);
    return state;
  }

  /** Resolves once the queue is empty (used by tests and the CLI). */
  async idle(): Promise<void> {
    while (this.pumping) await this.pumping;
  }

  // ---------- internals ----------

  private parseOptions(def: ActionDefinition, raw: unknown): unknown {
    if (def.parseOptions) return def.parseOptions(raw ?? def.defaultOptions);
    if (raw === undefined || raw === null) return def.defaultOptions;
    if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("options must be an object");
    return { ...(def.defaultOptions as object), ...(raw as object) };
  }

  private recoverInterrupted(): void {
    // The queue lives in memory, so anything mid-flight when the server stopped is
    // marked interrupted; the UI offers Resume, which re-queues from the first unfinished action.
    for (const state of listRunStates()) {
      if (TERMINAL.includes(state.status)) continue;
      for (const a of state.actions) {
        if (a.status === "running" || a.status === "awaiting_input") {
          a.status = "cancelled";
          a.error = "Interrupted by a server restart";
        }
      }
      state.error = "Interrupted by a server restart";
      this.setRunStatus(state, "interrupted");
    }
  }

  private enqueue(runId: string): void {
    this.queue.push(runId);
    if (!this.pumping) {
      this.pumping = this.pump().finally(() => {
        this.pumping = null;
      });
    }
  }

  private async pump(): Promise<void> {
    while (this.queue.length > 0) {
      const runId = this.queue.shift()!;
      const state = readRunState(runId);
      if (!state || state.status !== "queued") continue;
      try {
        await this.execute(state);
      } catch (err) {
        state.error = errorMessage(err);
        this.setRunStatus(state, "failed");
      } finally {
        this.active = null;
      }
      await this.finished(runId);
    }
  }

  private async finished(runId: string): Promise<void> {
    if (!this.onRunFinished) return;
    const state = readRunState(runId);
    if (!state || !TERMINAL.includes(state.status)) return;
    try {
      await this.onRunFinished(state);
    } catch (err) {
      this.eventLog(runId).append({ type: "log", level: "error", message: `After-run step failed: ${errorMessage(err)}` });
    }
  }

  private setRunStatus(state: RunState, status: RunStatus): void {
    state.status = status;
    if (TERMINAL.includes(status)) state.finishedAt = new Date().toISOString();
    writeRunState(state);
    this.eventLog(state.runId).append({ type: "run_status", status, ...(state.error ? { error: state.error } : {}) });
  }

  private setActionStatus(run: ActiveRun, action: ActionState, status: ActionStatus, extra: { error?: string; reason?: string } = {}): void {
    action.status = status;
    if (status === "running" && !action.startedAt) action.startedAt = new Date().toISOString();
    if (FINISHED_ACTION.includes(status)) action.finishedAt = new Date().toISOString();
    if (extra.error) action.error = extra.error;
    if (extra.reason) action.skipReason = extra.reason;
    writeRunState(run.state);
    run.log.append({ type: "action_status", actionId: action.id, status, ...extra });
  }

  private async execute(state: RunState): Promise<void> {
    const run: ActiveRun = {
      state,
      log: this.eventLog(state.runId),
      controller: new AbortController(),
      waiters: new Map(),
      findings: new Map(),
    };
    this.active = run;
    state.startedAt ??= new Date().toISOString();
    this.setRunStatus(state, "running");

    const appSettings = loadSettings();
    const guard = new DangerousActionGuard({ extraDeny: appSettings.denylistExtra, allow: appSettings.allowlistExtra });
    const byId = new Map(state.actions.map((a) => [a.id, a]));

    for (const action of state.actions) {
      if (action.status !== "pending") continue; // finished in a previous attempt, or ran attached to a foundation
      if (run.controller.signal.aborted) break;

      const def = this.registry.get(action.id);
      if (!def) {
        this.setActionStatus(run, action, "failed", { error: `Action "${action.id}" is no longer registered` });
        continue;
      }
      const blocked = def.dependsOn.find((d) => byId.get(d)?.status !== "succeeded");
      if (blocked) {
        this.setActionStatus(run, action, "skipped", { reason: `dependency "${blocked}" ${byId.get(blocked)?.status ?? "missing"}` });
        continue;
      }

      // Page collectors run inside their foundation action's page visits.
      const attached =
        def.kind === "foundation"
          ? state.actions.filter((a) => {
              const d = this.registry.get(a.id);
              return (
                a.status === "pending" &&
                d?.kind === "page-collector" &&
                d.dependsOn.includes(def.id) &&
                d.dependsOn.every((dep) => dep === def.id || byId.get(dep)?.status === "succeeded")
              );
            })
          : [];

      if (def.kind === "page-collector") {
        // Its foundation already finished without it (e.g. added on resume) — nothing to attach to.
        this.setActionStatus(run, action, "skipped", { reason: "its foundation action already ran" });
        continue;
      }

      await this.runAction(run, def, action, attached, guard);
    }

    if (run.controller.signal.aborted) {
      for (const a of state.actions) if (!FINISHED_ACTION.includes(a.status)) this.setActionStatus(run, a, "cancelled");
      this.setRunStatus(state, "cancelled");
      return;
    }
    const anyProblem = state.actions.some((a) => a.status === "failed" || a.status === "skipped");
    this.setRunStatus(state, anyProblem ? "completed_with_errors" : "completed");
  }

  private async runAction(
    run: ActiveRun,
    def: ActionDefinition,
    action: ActionState,
    attached: ActionState[],
    guard: DangerousActionGuard
  ): Promise<void> {
    this.setActionStatus(run, action, "running");
    for (const a of attached) this.setActionStatus(run, a, "running");

    const ctx = this.makeContext(run, def.id, guard);
    const collectorErrors = new Map<string, string>();
    ctx.collectors = attached.map((a) => {
      const cdef = this.registry.get(a.id)!;
      return this.isolateCollector(run, a.id, cdef.collector!(this.makeContext(run, a.id, guard), a.options), collectorErrors);
    });

    let ok = false;
    try {
      const result = await def.run!(ctx, action.options);
      this.persistResult(run, def, action, result);
      this.setActionStatus(run, action, "succeeded");
      ok = true;
    } catch (err) {
      if (run.controller.signal.aborted || err instanceof CancelledError) {
        this.setActionStatus(run, action, "cancelled");
      } else {
        this.setActionStatus(run, action, "failed", { error: errorMessage(err) });
      }
    }

    for (const a of attached) {
      const cdef = this.registry.get(a.id)!;
      const collector = ctx.collectors[attached.indexOf(a)];
      if (!ok) {
        this.setActionStatus(run, a, run.controller.signal.aborted ? "cancelled" : "failed", {
          error: run.controller.signal.aborted ? undefined : `foundation action "${def.id}" did not complete`,
        });
        continue;
      }
      try {
        if (collectorErrors.has(a.id)) throw new Error(collectorErrors.get(a.id));
        const result = await collector.finalize();
        this.persistResult(run, cdef, a, result);
        this.setActionStatus(run, a, "succeeded");
      } catch (err) {
        this.setActionStatus(run, a, "failed", { error: errorMessage(err) });
      }
    }
  }

  /** One failing collector is disabled and marked failed; it never breaks the crawl or the others. */
  private isolateCollector(run: ActiveRun, actionId: string, c: PageCollector, errors: Map<string, string>): PageCollector {
    const guarded =
      (fn: (page: any, pc: PageContext) => Promise<void>) =>
      async (page: any, pc: PageContext) => {
        if (errors.has(actionId)) return;
        try {
          await fn(page, pc);
        } catch (err) {
          errors.set(actionId, `on ${pc.url}: ${errorMessage(err)}`);
          run.log.append({ type: "log", level: "error", actionId, message: `Collector failed on ${pc.url}: ${errorMessage(err)}` });
        }
      };
    return {
      beforeNavigate: c.beforeNavigate ? guarded(c.beforeNavigate.bind(c)) : undefined,
      afterLoad: guarded(c.afterLoad.bind(c)),
      finalize: () => c.finalize(),
    };
  }

  private persistResult(run: ActiveRun, def: ActionDefinition, action: ActionState, data: unknown): void {
    const findings = run.findings.get(action.id) ?? [];
    const counts = emptyCounts();
    for (const f of findings) counts[f.severity]++;
    const partial = def.summarize ? def.summarize(data) : {};
    const summary: ActionSummary = { metrics: [], ...partial, findingCounts: counts };
    action.summary = summary;
    const dir = path.join(runDir(run.state.runId), "actions", action.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "result.json"), JSON.stringify({ actionId: action.id, summary, findings, data }, null, 2));
    run.log.append({ type: "action_summary", actionId: action.id, summary });
  }

  private makeContext(run: ActiveRun, actionId: string, guard: DangerousActionGuard): ActionContext {
    const state = run.state;
    const dir = path.join(runDir(state.runId), "actions", actionId);
    fs.mkdirSync(dir, { recursive: true });
    const action = state.actions.find((a) => a.id === actionId)!;
    const emit = (payload: RunEventPayload) => run.log.append(payload);

    return {
      runId: state.runId,
      runDir: runDir(state.runId),
      actionDir: dir,
      actionId,
      url: state.url,
      settings: state.settings,
      safety: state.safety,
      signal: run.controller.signal,
      guard,
      collectors: [],
      emit,
      event: (name, data) => emit({ type: "action_event", actionId, name, data }),
      progress: (done, total, message) => {
        action.progress = { done, total, message };
        emit({ type: "action_progress", actionId, done, total, message });
      },
      log: (level, message) => emit({ type: "log", level, actionId, message }),
      finding: (input) => {
        const finding: Finding = { ...input, id: input.id ?? findingId(actionId, input), actionId };
        const list = run.findings.get(actionId) ?? [];
        list.push(finding);
        run.findings.set(actionId, list);
        emit({ type: "finding", actionId, finding });
      },
      artifact: <T,>(id: string) => {
        const file = path.join(runDir(state.runId), "actions", id, "result.json");
        if (!fs.existsSync(file)) return undefined;
        return JSON.parse(fs.readFileSync(file, "utf-8")).data as T;
      },
      waitForInput: <T,>(prompt?: string) => {
        if (run.controller.signal.aborted) return Promise.reject(new CancelledError());
        this.setActionStatus(run, action, "awaiting_input");
        this.setRunStatus(state, "awaiting_input");
        emit({ type: "awaiting_input", actionId, prompt });
        return new Promise<T>((resolve, reject) => {
          run.waiters.set(actionId, {
            resolve: (v) => {
              this.setActionStatus(run, action, "running");
              this.setRunStatus(state, "running");
              resolve(v as T);
            },
            reject,
          });
        });
      },
      launchBrowser: () => this.launch(state.settings.headless),
    };
  }
}

import { ActionRegistry } from "../actions/registry";
import { registerBuiltinActions } from "../actions/builtin";
import { RunManager } from "./runManager";
import { generateReport } from "../report";
import { runDir } from "./paths";
import type { RunState } from "./types";

export function createRegistry(): ActionRegistry {
  return registerBuiltinActions(new ActionRegistry());
}

// Module-level singleton kept on globalThis so Next.js dev hot reloads don't spawn a second
// manager (and a second queue) while a run is executing.
const g = globalThis as unknown as { __seRunManager?: RunManager };

/** Builds the report when a run finishes; failures are logged on the run and never fail it. */
export async function buildReportAfterRun(state: RunState, manager: RunManager): Promise<void> {
  try {
    const model = await generateReport(runDir(state.runId));
    manager.eventLog(state.runId).append({ type: "report_ready", generatedAt: model.generatedAt });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    manager.eventLog(state.runId).append({ type: "report_ready", generatedAt: new Date().toISOString(), error: message });
  }
}

export function getRunManager(): RunManager {
  if (!g.__seRunManager) {
    const manager: RunManager = new RunManager({
      registry: createRegistry(),
      onRunFinished: (state) => buildReportAfterRun(state, manager),
    });
    g.__seRunManager = manager;
  }
  return g.__seRunManager;
}

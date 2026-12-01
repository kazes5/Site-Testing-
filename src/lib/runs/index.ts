import { ActionRegistry } from "../actions/registry";
import { registerBuiltinActions } from "../actions/builtin";
import { RunManager } from "./runManager";

export function createRegistry(): ActionRegistry {
  return registerBuiltinActions(new ActionRegistry());
}

// Module-level singleton kept on globalThis so Next.js dev hot reloads don't spawn a second
// manager (and a second queue) while a run is executing.
const g = globalThis as unknown as { __seRunManager?: RunManager };

export function getRunManager(): RunManager {
  if (!g.__seRunManager) g.__seRunManager = new RunManager({ registry: createRegistry() });
  return g.__seRunManager;
}

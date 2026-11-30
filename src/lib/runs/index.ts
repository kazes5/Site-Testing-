import { ActionRegistry } from "../actions/registry";
import { RunManager } from "./runManager";

// Built-in actions register here from Phase 1 on (crawl, ai-plan, review, …).
function createRegistry(): ActionRegistry {
  return new ActionRegistry();
}

// Module-level singleton kept on globalThis so Next.js dev hot reloads don't spawn a second
// manager (and a second queue) while a run is executing.
const g = globalThis as unknown as { __seRunManager?: RunManager };

export function getRunManager(): RunManager {
  if (!g.__seRunManager) g.__seRunManager = new RunManager({ registry: createRegistry() });
  return g.__seRunManager;
}

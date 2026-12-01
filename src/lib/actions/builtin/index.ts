import type { ActionRegistry } from "../registry";
import { aiPlanAction } from "./ai-plan";
import { discoverAction } from "./discover";
import { exportSuiteAction } from "./export-suite";
import { extractAction } from "./extract";
import { reviewAction } from "./review";
import { runSuiteAction } from "./run-suite";
import { smokeAction } from "./smoke";

/** Every built-in action, in catalog order (PLAN_V2 §2). */
export function registerBuiltinActions(registry: ActionRegistry): ActionRegistry {
  registry.register(discoverAction);
  registry.register(extractAction);
  registry.register(smokeAction);
  registry.register(aiPlanAction);
  registry.register(reviewAction);
  registry.register(exportSuiteAction);
  registry.register(runSuiteAction);
  return registry;
}

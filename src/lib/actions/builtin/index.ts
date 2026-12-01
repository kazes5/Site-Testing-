import type { ActionRegistry } from "../registry";
import { aiPlanAction } from "./ai-plan";
import { discoverAction } from "./discover";
import { exportSuiteAction } from "./export-suite";
import { extractAction } from "./extract";
import { formValidationAction } from "./form-validation";
import { headersAction } from "./headers";
import { linksAction } from "./links";
import { reviewAction } from "./review";
import { runSuiteAction } from "./run-suite";
import { smokeAction } from "./smoke";

/** Every built-in action, in catalog order (PLAN_V2 §2). */
export function registerBuiltinActions(registry: ActionRegistry): ActionRegistry {
  registry.register(discoverAction);
  registry.register(extractAction);
  registry.register(smokeAction);
  registry.register(linksAction);
  registry.register(formValidationAction);
  registry.register(headersAction);
  registry.register(aiPlanAction);
  registry.register(reviewAction);
  registry.register(exportSuiteAction);
  registry.register(runSuiteAction);
  return registry;
}

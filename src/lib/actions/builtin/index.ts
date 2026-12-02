import type { ActionRegistry } from "../registry";
import { a11yAction } from "./a11y";
import { aiPlanAction } from "./ai-plan";
import { discoverAction } from "./discover";
import { exportSuiteAction } from "./export-suite";
import { extractAction } from "./extract";
import { flowTestsAction } from "./flow-tests";
import { flowsAction } from "./flows";
import { formValidationAction } from "./form-validation";
import { fuzzAction } from "./fuzz";
import { headersAction } from "./headers";
import { linksAction } from "./links";
import { negativePathsAction } from "./negative-paths";
import { performanceAction } from "./performance";
import { responsiveAction } from "./responsive";
import { reviewAction } from "./review";
import { runSuiteAction } from "./run-suite";
import { smokeAction } from "./smoke";
import { visualAction } from "./visual";

/** Every built-in action, in catalog order (PLAN.md §2). */
export function registerBuiltinActions(registry: ActionRegistry): ActionRegistry {
  registry.register(discoverAction);
  registry.register(extractAction);
  registry.register(flowsAction);
  registry.register(smokeAction);
  registry.register(linksAction);
  registry.register(formValidationAction);
  registry.register(flowTestsAction);
  registry.register(fuzzAction);
  registry.register(negativePathsAction);
  registry.register(headersAction);
  registry.register(a11yAction);
  registry.register(performanceAction);
  registry.register(responsiveAction);
  registry.register(visualAction);
  registry.register(aiPlanAction);
  registry.register(reviewAction);
  registry.register(exportSuiteAction);
  registry.register(runSuiteAction);
  return registry;
}

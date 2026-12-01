import type { ActionRegistry } from "../registry";
import { discoverAction } from "./discover";
import { extractAction } from "./extract";
import { formValidationAction } from "./form-validation";
import { headersAction } from "./headers";
import { linksAction } from "./links";

/** Every built-in action, in catalog order (PLAN_V2 §2). */
export function registerBuiltinActions(registry: ActionRegistry): ActionRegistry {
  registry.register(discoverAction);
  registry.register(extractAction);
  registry.register(linksAction);
  registry.register(formValidationAction);
  registry.register(headersAction);
  return registry;
}

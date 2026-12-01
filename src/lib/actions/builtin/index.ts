import type { ActionRegistry } from "../registry";
import { discoverAction } from "./discover";
import { extractAction } from "./extract";

/** Every built-in action, in catalog order (PLAN_V2 §2). */
export function registerBuiltinActions(registry: ActionRegistry): ActionRegistry {
  registry.register(discoverAction);
  registry.register(extractAction);
  return registry;
}

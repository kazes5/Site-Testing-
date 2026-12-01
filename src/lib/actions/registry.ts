import type { ActionDefinition } from "./types";

export class ActionResolutionError extends Error {}

export interface ResolvedActions {
  order: ActionDefinition[]; // dependencies always before dependents
  autoIncluded: Set<string>; // ids added only because something selected depends on them
}

export class ActionRegistry {
  private defs = new Map<string, ActionDefinition>();

  register(def: ActionDefinition): void {
    if (this.defs.has(def.id)) throw new Error(`Action "${def.id}" is already registered`);
    if (def.kind === "page-collector") {
      if (!def.collector) throw new Error(`Page collector "${def.id}" must define collector()`);
    } else if (!def.run) {
      throw new Error(`Action "${def.id}" (${def.kind}) must define run()`);
    }
    this.defs.set(def.id, def);
  }

  get(id: string): ActionDefinition | undefined {
    return this.defs.get(id);
  }

  list(): ActionDefinition[] {
    return Array.from(this.defs.values());
  }

  /**
   * Expands the user's selection with every prerequisite and returns a topological order.
   * Depth-first in selection order, so the result follows what the user picked wherever
   * dependencies allow. Unknown ids, cycles and malformed page collectors are rejected.
   */
  resolve(selected: string[]): ResolvedActions {
    if (selected.length === 0) throw new ActionResolutionError("Select at least one action");
    const explicit = new Set(selected);

    // 1. Closure: the selection plus every hard prerequisite.
    const included = new Set<string>();
    const close = (id: string, trail: string[]) => {
      const def = this.defs.get(id);
      if (!def) {
        const via = trail.length ? ` (required by ${trail[trail.length - 1]})` : "";
        throw new ActionResolutionError(`Unknown action "${id}"${via}`);
      }
      if (included.has(id)) return;
      included.add(id);
      for (const dep of def.dependsOn) close(dep, [...trail, id]);
    };
    for (const id of selected) close(id, []);

    // 2. Topological order over hard deps plus soft (runsAfter) edges within the closure.
    const order: ActionDefinition[] = [];
    const state = new Map<string, "visiting" | "done">();
    const visit = (id: string, trail: string[]) => {
      const def = this.defs.get(id)!;
      const s = state.get(id);
      if (s === "done") return;
      if (s === "visiting") throw new ActionResolutionError(`Dependency cycle: ${[...trail, id].join(" → ")}`);
      state.set(id, "visiting");
      for (const dep of def.dependsOn) visit(dep, [...trail, id]);
      for (const soft of def.runsAfter ?? []) if (included.has(soft)) visit(soft, [...trail, id]);
      state.set(id, "done");
      order.push(def);
    };
    for (const id of selected) visit(id, []);

    // A page collector piggybacks on exactly one foundation action's page visits.
    for (const def of order) {
      if (def.kind !== "page-collector") continue;
      const foundations = def.dependsOn.filter((d) => this.defs.get(d)?.kind === "foundation");
      if (foundations.length !== 1) {
        throw new ActionResolutionError(`Page collector "${def.id}" must depend on exactly one foundation action`);
      }
    }

    return { order, autoIncluded: new Set(order.map((d) => d.id).filter((id) => !explicit.has(id))) };
  }
}

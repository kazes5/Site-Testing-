// Display metadata for the action picker. Registered actions come from /api/actions; the
// rest of the PLAN.md catalog is shown greyed out with the phase it arrives in.

export interface CatalogAction {
  id: string;
  label: string;
  description: string;
  category: string;
  kind: string;
  risk: "passive" | "interactive" | "intrusive";
  dependsOn: string[];
  runsAfter?: string[];
  defaultOptions: Record<string, unknown>;
  /** false when the action can't run here (e.g. ai-plan without an API key). */
  available?: boolean;
  unavailableReason?: string | null;
}

export const CATEGORY_ORDER = ["Mapping", "Functional", "Robustness", "Non-functional", "Security", "Maintenance", "Suite"];

export const PLANNED: { id: string; label: string; category: string; risk: CatalogAction["risk"]; phase: number }[] = [
  { id: "flows", label: "Capture flows (state graph)", category: "Mapping", risk: "interactive", phase: 4 },
  { id: "smoke", label: "Smoke", category: "Functional", risk: "passive", phase: 2 },
  { id: "links", label: "Link checks", category: "Functional", risk: "passive", phase: 2 },
  { id: "form-validation", label: "Form validation", category: "Functional", risk: "interactive", phase: 2 },
  { id: "flow-tests", label: "Flow tests", category: "Functional", risk: "interactive", phase: 4 },
  { id: "fuzz", label: "Fuzzing", category: "Robustness", risk: "interactive", phase: 4 },
  { id: "negative-paths", label: "Negative paths", category: "Robustness", risk: "interactive", phase: 4 },
  { id: "a11y", label: "Accessibility", category: "Non-functional", risk: "passive", phase: 5 },
  { id: "performance", label: "Performance", category: "Non-functional", risk: "passive", phase: 5 },
  { id: "responsive", label: "Responsive & cross-browser", category: "Non-functional", risk: "passive", phase: 5 },
  { id: "visual", label: "Visual regression", category: "Non-functional", risk: "passive", phase: 5 },
  { id: "headers", label: "Headers & cookies", category: "Security", risk: "passive", phase: 2 },
  { id: "auth-checks", label: "Auth checks", category: "Security", risk: "intrusive", phase: 6 },
  { id: "injection", label: "Injection & XSS", category: "Security", risk: "intrusive", phase: 6 },
  { id: "rate-limits", label: "Rate limits", category: "Security", risk: "intrusive", phase: 6 },
  { id: "map-diff", label: "Map diffing", category: "Maintenance", risk: "passive", phase: 7 },
  { id: "ai-plan", label: "AI-suggested test cases", category: "Suite", risk: "passive", phase: 2 },
  { id: "export-suite", label: "Export Playwright suite", category: "Suite", risk: "passive", phase: 2 },
];

export const RISK_LABEL: Record<CatalogAction["risk"], string> = {
  passive: "passive",
  interactive: "interactive",
  intrusive: "intrusive",
};

export function humanize(key: string): string {
  const s = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

/** Every prerequisite of the selected ids (transitively). These show as ticked and locked. */
export function prerequisites(selected: Set<string>, actions: CatalogAction[]): Set<string> {
  const byId = new Map(actions.map((a) => [a.id, a]));
  const out = new Set<string>();
  const visit = (id: string) => {
    for (const dep of byId.get(id)?.dependsOn ?? []) {
      if (!out.has(dep)) {
        out.add(dep);
        visit(dep);
      }
    }
  };
  selected.forEach(visit);
  return out;
}

/**
 * Actions that can't be selected: unavailable themselves, or needing (transitively) an
 * unavailable action. Maps id → reason shown on the card.
 */
export function blockedActions(actions: CatalogAction[]): Map<string, string> {
  const byId = new Map(actions.map((a) => [a.id, a]));
  const out = new Map<string, string>();
  const visit = (id: string, seen: Set<string>): string | null => {
    if (out.has(id)) return out.get(id)!;
    const a = byId.get(id);
    if (!a || seen.has(id)) return null;
    seen.add(id);
    if (a.available === false) return a.unavailableReason || "Not available in this environment";
    for (const dep of a.dependsOn) {
      if (visit(dep, seen) !== null) return `Needs “${byId.get(dep)?.label ?? dep}”, which is unavailable`;
    }
    return null;
  };
  for (const a of actions) {
    const reason = visit(a.id, new Set());
    if (reason) out.set(a.id, reason);
  }
  return out;
}

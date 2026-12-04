// Display metadata for the action picker. Registered actions come from /api/actions; the
// rest of the PLAN.md catalog (not built yet) is shown greyed out with the phase it arrives in.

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
  { id: "map-diff", label: "Map diffing", category: "Maintenance", risk: "passive", phase: 7 },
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

/** Options the safety summary already explains in words; the rest are listed as "Name value". */
const EXPLAINED_OPTIONS: Record<string, string[]> = { idor: ["secondProfile"], "rate-limits": ["attempts"] };

function optionList(id: string, opts: Record<string, unknown>): string {
  const skip = EXPLAINED_OPTIONS[id] ?? [];
  const parts = Object.entries(opts)
    .filter(([k, v]) => !skip.includes(k) && (typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && v !== "")))
    .map(([k, v]) => `${humanize(k).toLowerCase()} ${typeof v === "boolean" ? (v ? "on" : "off") : String(v)}`);
  return parts.length ? ` Options: ${parts.join(", ")}.` : "";
}

/**
 * What one intrusive action will send, in plain words, from its current options. Shown in the
 * New run safety panel before the intrusive opt-in.
 */
export function intrusiveSummary(
  action: Pick<CatalogAction, "id" | "label" | "description">,
  options: Record<string, unknown> | undefined,
  ctx: { authProfile: string; allowSubmissions: boolean }
): { text: string; warning?: string } {
  const opts = options ?? {};
  switch (action.id) {
    case "idor": {
      const b = typeof opts.secondProfile === "string" ? opts.secondProfile : "";
      const a = ctx.authProfile ? `“${ctx.authProfile}”` : "the “Log in with” session";
      return {
        text: `${action.label}: replays the object URLs seen as ${a} (user A) with login session ${b ? `“${b}”` : "B"} (user B). GET requests only.${optionList(action.id, opts)}`,
        warning: !ctx.authProfile
          ? "Choose a “Log in with” session for user A."
          : !b
            ? "Choose a second login session in the IDOR options."
            : b === ctx.authProfile
              ? "The second login session must differ from “Log in with”."
              : undefined,
      };
    }
    case "injection":
      return {
        text: `${action.label}: harmless markers (an inert <b data-qa-inj> tag and a single quote) into URL query parameters and GET form fields; POST forms only in full mode (${ctx.allowSubmissions ? "form submissions are allowed for this run" : "staging or demo hosts, or form submissions allowed"}). Nothing is executed.${optionList(action.id, opts)}`,
      };
    case "rate-limits": {
      const n = typeof opts.attempts === "number" && Number.isFinite(opts.attempts) ? opts.attempts : 10;
      const shown = Math.max(1, Math.min(100, Math.round(n)));
      return {
        text: `${action.label}: up to ${shown} invalid login attempt${shown === 1 ? "" : "s"} per form with dummy credentials (never real ones), on login-like forms (a password field).${optionList(action.id, opts)}`,
        warning: n > 100 ? "Attempts are capped at 100 per form." : n < 1 ? "Attempts must be at least 1." : undefined,
      };
    }
    default:
      return { text: `${action.label}: ${action.description}${optionList(action.id, opts)}` };
  }
}

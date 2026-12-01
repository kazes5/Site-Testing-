// Rule catalog: plain-language text for every finding rule id, used by the report (both
// editions) and by the dashboard's findings table for group titles. Pure data, importable
// on the client. Dev A owns the entries; add one for every ruleId an action can emit.
import type { Severity } from "../actions/types";

export interface RuleInfo {
  id: string; // "<action>:<rule>"
  title: string; // short technical title, e.g. "Broken link"
  plainTitle: string; // client wording, e.g. "Some links lead nowhere"
  whatItMeans: string; // one or two sentences, no jargon
  whyItMatters: string; // visitor or business impact
  impact: string; // one line for the client edition
  recommendation: string; // default fix when the finding carries none
  helpUrl?: string;
  defaultSeverity?: Severity;
}

export const RULES: Record<string, RuleInfo> = {
  // Filled in by dev A (Phase 3).
};

function humanizeRule(id: string): string {
  const rule = id.split(":").pop() ?? id;
  const s = rule.replace(/[-_]/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Catalog entry for a rule id, or a readable fallback derived from the id. */
export function ruleInfo(id: string): RuleInfo {
  const known = RULES[id];
  if (known) return known;
  const title = humanizeRule(id);
  return {
    id,
    title,
    plainTitle: title,
    whatItMeans: "",
    whyItMatters: "",
    impact: "",
    recommendation: "",
  };
}

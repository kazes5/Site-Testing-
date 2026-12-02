// The production notice (PLAN.md §6.1): shown prominently when form submissions or intrusive
// tests ran against a host treated as production, with the date, the confirmed hostname
// and the opt-ins used.
import type { RunState } from "../../runs/types";
import { formatDate, listJoin } from "./text";

function ran(a: RunState["actions"][number]): boolean {
  return !!a.startedAt || a.status === "succeeded" || a.status === "failed" || a.status === "running" || a.status === "awaiting_input";
}

export function productionNotice(state: RunState): string | null {
  const s = state.safety;
  if (!s || s.hostLabel !== "production") return null;
  const interactive = state.actions.filter((a) => a.risk === "interactive" && ran(a));
  const intrusive = state.actions.filter((a) => a.risk === "intrusive" && ran(a));
  const submissions = s.interactiveMode === "full" && interactive.length > 0;
  const intrusiveRan = s.intrusiveAllowed && intrusive.length > 0;
  if (!submissions && !intrusiveRan) return null;

  const date = formatDate(state.startedAt ?? s.attestedAt);
  const what = [submissions ? "form submissions" : null, intrusiveRan ? "intrusive tests" : null].filter(Boolean) as string[];
  const lead = intrusiveRan
    ? `Intrusive tests were run against production at the user's request on ${date}`
    : `Form submissions were allowed against production at the user's request on ${date}`;
  const host = s.confirmedHost ?? s.host;
  const optIns = [s.optIns?.formSubmissions ? '"Allow form submissions on this site"' : null, s.optIns?.intrusive ? '"Run intrusive tests against this site"' : null].filter(
    Boolean
  ) as string[];
  const actions = [...(submissions ? interactive : []), ...(intrusiveRan ? intrusive : [])].map((a) => a.label);
  return [
    `${lead}.`,
    `Host: ${host}${s.confirmedHost ? " (hostname typed to confirm)" : ""}.`,
    optIns.length ? `Opt-ins: ${listJoin(optIns)}.` : null,
    `Checks that could send ${listJoin(what)}: ${listJoin(Array.from(new Set(actions)))}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

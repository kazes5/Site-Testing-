import type { RiskTier, SafetyDecision, SafetyOptIns } from "../runs/types";
import { AppSettings, hostLabelFor, normalizeHost } from "./settings";

export interface SafetyGateInput {
  url: string;
  actions: { id: string; label?: string; risk: RiskTier }[];
  attestation: boolean;
  optIns?: Partial<SafetyOptIns>;
  confirmHost?: string;
  settings: AppSettings;
  now?: Date;
}

export type SafetyGateResult = { ok: true; decision: SafetyDecision } | { ok: false; errors: string[] };

/**
 * Decides whether a run may start and in which mode (PLAN.md §6, §6.1):
 * - every run needs the permission attestation;
 * - intrusive actions run only when explicitly asked for in this run: the intrusive opt-in
 *   plus the hostname typed to confirm — on any host, production included;
 * - interactive actions are read-only on production unless the form-submissions opt-in is
 *   given (also confirmed by typing the hostname); staging/demo hosts are full by default.
 */
export function evaluateRunSafety(input: SafetyGateInput): SafetyGateResult {
  const errors: string[] = [];

  let host = "";
  try {
    const u = new URL(input.url);
    if (u.protocol !== "http:" && u.protocol !== "https:") errors.push("Only http:// and https:// URLs can be tested");
    host = normalizeHost(u.hostname);
  } catch {
    errors.push("The URL is not valid");
  }

  if (!input.attestation) {
    errors.push("Confirm that you own this site or have permission to test it");
  }

  const optIns: SafetyOptIns = {
    formSubmissions: !!input.optIns?.formSubmissions,
    intrusive: !!input.optIns?.intrusive,
  };
  const confirmed = !!host && !!input.confirmHost && normalizeHost(input.confirmHost) === host;
  const hostLabel = host ? hostLabelFor(host, input.settings) : "production";

  const intrusive = input.actions.filter((a) => a.risk === "intrusive");
  if (intrusive.length > 0) {
    const names = intrusive.map((a) => a.label ?? a.id).join(", ");
    if (!optIns.intrusive) {
      errors.push(`Intrusive actions selected (${names}): tick "Run intrusive tests against this site" to run them`);
    } else if (!confirmed) {
      errors.push(`Type the hostname "${host}" to confirm intrusive tests`);
    }
  }

  let interactiveMode: SafetyDecision["interactiveMode"] = hostLabel === "production" ? "read-only" : "full";
  if (hostLabel === "production" && optIns.formSubmissions) {
    if (confirmed) interactiveMode = "full";
    else errors.push(`Type the hostname "${host}" to confirm form submissions on this production site`);
  }

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    decision: {
      host,
      hostLabel,
      interactiveMode,
      intrusiveAllowed: intrusive.length > 0,
      optIns,
      confirmedHost: confirmed ? host : null,
      attestedAt: (input.now ?? new Date()).toISOString(),
    },
  };
}

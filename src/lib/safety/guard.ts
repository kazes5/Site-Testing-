// Dangerous-action guard (PLAN_V2 §6.3): every click/submit by every engine is checked
// here first. Matching elements are skipped and recorded, so the map shows what was *not*
// explored. It stays on even when the user opts in to form submissions or intrusive tests.

export interface GuardTarget {
  label?: string | null; // accessible name / visible text
  href?: string | null;
  formAction?: string | null;
  locator?: string | null;
}

export interface GuardVerdict {
  dangerous: boolean;
  matched?: string; // the rule or term that matched
  overridden?: boolean; // matched, but allowed by an allowlist term or a per-element override
}

export const DEFAULT_DENYLIST: { id: string; pattern: RegExp }[] = [
  { id: "delete", pattern: /\b(delete|remove|destroy|erase|purge|discard)\b/i },
  { id: "cancel", pattern: /\bcancel\s+(my\s+)?(subscription|order|account|membership|plan|booking|reservation)\b/i },
  { id: "unsubscribe", pattern: /\b(unsubscribe|opt[\s-]?out)\b/i },
  { id: "deactivate", pattern: /\b(deactivate|close\s+(my\s+)?account|disable\s+(my\s+)?account|terminate)\b/i },
  { id: "payment", pattern: /\b(pay|pay\s+now|payment|purchase|buy(\s+now)?)\b/i },
  { id: "order", pattern: /\b(place|submit|confirm|complete)\s+(my\s+|the\s+)?(order|purchase|payment|booking|checkout)\b/i },
  { id: "money", pattern: /\b(transfer|send\s+money|withdraw|wire)\b/i },
  { id: "logout", pattern: /\b(log\s?out|sign\s?out|log\s?off|sign\s?off)\b/i },
];

function hrefText(value: string): string {
  // "/account/delete-user?x=1" → "account delete user x 1" so path segments match as words.
  let p = value;
  try {
    const u = new URL(value, "http://placeholder.invalid");
    p = `${u.pathname} ${u.search}`;
  } catch {
    /* use raw */
  }
  try {
    p = decodeURIComponent(p);
  } catch {
    /* keep encoded */
  }
  return p.replace(/[^A-Za-z0-9]+/g, " ").trim();
}

export interface GuardOptions {
  extraDeny?: string[]; // case-insensitive substrings
  allow?: string[]; // case-insensitive substrings that override a denylist match
  allowedLocators?: string[]; // per-element overrides for this run, set from the graph view
}

export class DangerousActionGuard {
  private readonly extraDeny: string[];
  private readonly allow: string[];
  private readonly allowedLocators: Set<string>;

  constructor(opts: GuardOptions = {}) {
    this.extraDeny = (opts.extraDeny ?? []).map((s) => s.toLowerCase());
    this.allow = (opts.allow ?? []).map((s) => s.toLowerCase());
    this.allowedLocators = new Set(opts.allowedLocators ?? []);
  }

  check(target: GuardTarget): GuardVerdict {
    const texts = [
      target.label ?? "",
      target.href ? hrefText(target.href) : "",
      target.formAction ? hrefText(target.formAction) : "",
    ].filter(Boolean);

    let matched: string | undefined;
    for (const text of texts) {
      const rule = DEFAULT_DENYLIST.find((r) => r.pattern.test(text));
      if (rule) {
        matched = rule.id;
        break;
      }
      const lower = text.toLowerCase();
      const extra = this.extraDeny.find((term) => lower.includes(term));
      if (extra) {
        matched = `custom:${extra}`;
        break;
      }
    }
    if (!matched) return { dangerous: false };

    const allowedByTerm = texts.some((t) => this.allow.some((term) => t.toLowerCase().includes(term)));
    const allowedByLocator = !!target.locator && this.allowedLocators.has(target.locator);
    if (allowedByTerm || allowedByLocator) return { dangerous: false, matched, overridden: true };
    return { dangerous: true, matched };
  }
}

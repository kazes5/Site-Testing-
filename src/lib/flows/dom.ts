// Browser side of the flow explorer: one snapshot of the current UI state (clickable
// candidates with stable locators, open dialogs, and the raw string behind the DOM signature).
import crypto from "crypto";
import type { Page } from "playwright";

export interface Candidate {
  kind: "click" | "submit";
  role: "button" | "link" | "tab";
  label: string | null;
  locator: string;
  href?: string; // links: absolute URL
  formLocator?: string; // submit buttons: their form (#id or form >> nth=i)
  formAction?: string;
  formMethod?: string;
}

export interface UiSnapshot {
  url: string;
  title: string;
  dialogs: number; // visible role=dialog / alertdialog / aria-modal / <dialog open>
  dialogLabel: string | null;
  signature: string; // hash of the visible interactive-element set
  candidates: Candidate[];
}

export function candidateKey(c: Pick<Candidate, "role" | "label" | "href" | "locator">): string {
  let href = "";
  if (c.href) {
    try {
      const u = new URL(c.href);
      href = u.pathname + u.search;
    } catch {
      href = c.href;
    }
  }
  return `${c.role}|${c.label ?? c.locator}|${href}`;
}

export function hashSignature(raw: string): string {
  return crypto.createHash("sha1").update(raw).digest("hex").slice(0, 12);
}

/** Reads the page. Never reads field values. */
export async function snapshot(page: Page): Promise<UiSnapshot> {
  const raw = await page.evaluate(() => {
    const visible = (el: Element) => {
      const r = (el as HTMLElement).getBoundingClientRect();
      const s = getComputedStyle(el as HTMLElement);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && !(el as HTMLElement).closest("[hidden], [inert]");
    };
    const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
    const q = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const forms = Array.from(document.querySelectorAll("form"));
    const formLoc = (f: HTMLFormElement) => (f.id ? `#${CSS.escape(f.id)}` : `form >> nth=${forms.indexOf(f)}`);

    const dialogs = Array.from(document.querySelectorAll('[role=dialog], [role=alertdialog], [aria-modal="true"], dialog[open]')).filter(visible);
    const dialogLabel = dialogs.length ? clean(dialogs[0].getAttribute("aria-label")) || null : null;

    const seen = new Map<string, number>();
    const candidates: Record<string, unknown>[] = [];
    const sig: string[] = [];
    const els = Array.from(document.querySelectorAll('a[href], button, [role=button], [role=tab], input[type=submit], input[type=button]'));
    for (const el of els) {
      if (!visible(el) || (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") continue;
      const tag = el.tagName.toLowerCase();
      const roleAttr = el.getAttribute("role");
      const role = roleAttr === "tab" ? "tab" : tag === "a" && !roleAttr ? "link" : "button";
      const label =
        clean(el.getAttribute("aria-label")) || clean((el as HTMLElement).innerText) || clean((el as HTMLInputElement).value) || clean(el.getAttribute("title")) || null;
      sig.push(`${role}|${label ?? ""}|${el.getAttribute("aria-selected") ?? ""}|${el.getAttribute("aria-expanded") ?? ""}`);
      let locator: string;
      if (label) {
        locator = `role=${role}[name="${q(label)}"]`;
        const n = seen.get(locator) ?? 0;
        seen.set(locator, n + 1);
        if (n > 0) locator = `${locator} >> nth=${n}`;
      } else if (el.id) locator = `#${CSS.escape(el.id)}`;
      else continue; // nothing stable to point at
      const form = (el as HTMLButtonElement).form ?? null;
      const type = (el.getAttribute("type") ?? "").toLowerCase();
      const isSubmit = !!form && (tag === "button" ? type === "" || type === "submit" : tag === "input" && type === "submit");
      const c: Record<string, unknown> = { kind: isSubmit ? "submit" : "click", role, label, locator };
      if (tag === "a") c.href = (el as HTMLAnchorElement).href;
      if (isSubmit && form) {
        c.formLocator = formLoc(form);
        c.formAction = form.action;
        c.formMethod = (form.getAttribute("method") ?? "get").toUpperCase();
      }
      candidates.push(c);
    }
    document.querySelectorAll("input, select, textarea").forEach((el) => {
      if (visible(el) && (el as HTMLInputElement).type !== "hidden") sig.push(`field|${el.getAttribute("name") ?? el.id}`);
    });
    sig.push(`dialogs|${dialogs.length}`);
    return { url: location.href, title: document.title, dialogs: dialogs.length, dialogLabel, sig: sig.sort().join("\n"), candidates };
  });
  return {
    url: raw.url,
    title: raw.title,
    dialogs: raw.dialogs,
    dialogLabel: raw.dialogLabel,
    signature: hashSignature(raw.sig),
    candidates: raw.candidates as unknown as Candidate[],
  };
}

import type { Page } from "playwright";
import type { PageStructure } from "./types";

const MAX_ELEMENTS = 300;

/**
 * Reads every input, select, textarea, button, a, form and [role=button] on the page and
 * records label, type, name, required flag and constraints, plus each form's action and
 * method. Field values are never read (privacy: pages may be pre-filled for logged-in users).
 */
export async function extractPageStructure(page: Page): Promise<PageStructure> {
  return page.evaluate((maxElements: number) => {
    const clean = (s: string | null | undefined, max = 120): string | null => {
      const t = (s ?? "").replace(/\s+/g, " ").trim();
      return t ? t.slice(0, max) : null;
    };
    const cssEscape = (s: string) => (window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/[^a-zA-Z0-9_-]/g, "\\$&"));
    const q = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const isVisible = (el: Element) => {
      const r = (el as HTMLElement).getBoundingClientRect();
      const style = getComputedStyle(el as HTMLElement);
      return r.width > 0 && r.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    };
    const textOf = (el: Element) => clean((el as HTMLElement).innerText ?? el.textContent);
    const labelledBy = (el: Element) => {
      const ids = el.getAttribute("aria-labelledby");
      if (!ids) return null;
      return clean(ids.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" "));
    };

    const fieldLabel = (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) =>
      labelledBy(el) ??
      clean(el.getAttribute("aria-label")) ??
      clean(el.labels?.[0]?.innerText) ??
      clean(el.getAttribute("placeholder")) ??
      clean(el.getAttribute("title"));

    const controlName = (el: Element) => {
      const img = el.querySelector("img[alt]");
      return (
        labelledBy(el) ??
        clean(el.getAttribute("aria-label")) ??
        textOf(el) ??
        clean((el as HTMLInputElement).value && el.tagName === "INPUT" ? (el as HTMLInputElement).value : null) ??
        clean(el.getAttribute("title")) ??
        clean(img?.getAttribute("alt"))
      );
    };

    const fieldLocator = (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, label: string | null) => {
      if (el.id) return `#${cssEscape(el.id)}`;
      if (el.name) return `${el.tagName.toLowerCase()}[name="${q(el.name)}"]`;
      const ph = el.getAttribute("placeholder");
      if (ph) return `[placeholder="${q(ph)}"]`;
      if (label) return `${el.tagName.toLowerCase()}[aria-label="${q(label)}"]`;
      return el.tagName.toLowerCase();
    };

    const formIds = new Map<HTMLFormElement, string>();
    const allForms = Array.from(document.querySelectorAll("form"));
    allForms.forEach((f, i) => formIds.set(f, f.id || f.getAttribute("name") || `form-${i}`));

    const fieldRecord = (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) => {
      const label = fieldLabel(el);
      const tag = el.tagName.toLowerCase() as "input" | "select" | "textarea";
      const input = el as HTMLInputElement;
      const constraints: Record<string, unknown> = {};
      const attr = (n: string) => el.getAttribute(n);
      if (attr("pattern")) constraints.pattern = attr("pattern");
      if (attr("min")) constraints.min = attr("min");
      if (attr("max")) constraints.max = attr("max");
      if (attr("minlength")) constraints.minLength = Number(attr("minlength"));
      if (attr("maxlength")) constraints.maxLength = Number(attr("maxlength"));
      if (attr("step")) constraints.step = attr("step");
      if (attr("autocomplete")) constraints.autocomplete = attr("autocomplete");
      if (el.hasAttribute("multiple")) constraints.multiple = true;
      if (tag === "select") {
        constraints.options = Array.from((el as HTMLSelectElement).options)
          .slice(0, 50)
          .map((o) => clean(o.label || o.text, 60) ?? "")
          .filter(Boolean);
      }
      return {
        locator: fieldLocator(el, label),
        label,
        name: el.getAttribute("name"),
        id: el.id || null,
        tag,
        type: tag === "input" ? (input.type || "text").toLowerCase() : tag === "select" ? (el as HTMLSelectElement).type : "textarea",
        required: el.required || el.getAttribute("aria-required") === "true",
        disabled: el.disabled,
        visible: isVisible(el),
        constraints,
      };
    };

    const isFieldEl = (el: Element) => el.matches("input, select, textarea") && !el.matches("input[type=submit], input[type=button], input[type=reset], input[type=image]");

    const forms = allForms.map((form) => {
      const controls = Array.from(form.elements).filter(isFieldEl) as (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[];
      const hidden = controls.filter((c) => c.tagName === "INPUT" && (c as HTMLInputElement).type === "hidden");
      const submitEl =
        (Array.from(form.elements).find((e) => e.matches("button[type=submit], input[type=submit], input[type=image]")) as HTMLElement | undefined) ??
        (Array.from(form.querySelectorAll("button")).find((b) => !b.getAttribute("type")) as HTMLElement | undefined);
      const id = formIds.get(form)!;
      const submitLabel = submitEl ? controlName(submitEl) : null;
      const formLocator = form.id
        ? `#${cssEscape(form.id)}`
        : form.getAttribute("name")
        ? `form[name="${q(form.getAttribute("name")!)}"]`
        : `form >> nth=${allForms.indexOf(form)}`;
      return {
        id,
        locator: formLocator,
        name: form.getAttribute("name"),
        action: form.action || location.href,
        method: (form.getAttribute("method") || "get").toUpperCase(),
        enctype: form.getAttribute("enctype"),
        fields: controls.filter((c) => !hidden.includes(c)).map(fieldRecord),
        hiddenFieldCount: hidden.length,
        submit: submitEl
          ? { locator: submitLabel ? `role=button[name="${q(submitLabel)}"]` : `${formLocator} >> [type=submit]`, label: submitLabel }
          : null,
      };
    });

    const looseFields = (Array.from(document.querySelectorAll("input, select, textarea")) as (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[])
      .filter((el) => isFieldEl(el) && !el.form && !(el.tagName === "INPUT" && (el as HTMLInputElement).type === "hidden"))
      .map(fieldRecord);

    const elements: Record<string, unknown>[] = [];
    let truncated = false;
    const push = (e: Record<string, unknown>) => {
      if (elements.length >= maxElements) truncated = true;
      else elements.push(e);
    };

    document.querySelectorAll("a[href]").forEach((el) => {
      const a = el as HTMLAnchorElement;
      if (/^(javascript|mailto|tel|data):/i.test(a.getAttribute("href") || "")) return;
      const label = controlName(a);
      push({
        kind: "link",
        label,
        locator: label ? `role=link[name="${q(label)}"]` : `a[href="${q(a.getAttribute("href") || "")}"]`,
        href: a.href,
        visible: isVisible(a),
      });
    });

    document.querySelectorAll("button, [role=button], input[type=submit], input[type=button], input[type=reset], input[type=image]").forEach((el) => {
      const label = controlName(el);
      const form = (el as HTMLButtonElement).form ?? null;
      push({
        kind: "button",
        label,
        locator: label ? `role=button[name="${q(label)}"]` : el.id ? `#${cssEscape(el.id)}` : el.tagName.toLowerCase(),
        type: (el as HTMLButtonElement).type || (el.getAttribute("role") === "button" ? "button" : undefined),
        formId: form ? formIds.get(form) ?? null : null,
        visible: isVisible(el),
      });
    });

    return { forms, looseFields, elements, truncated };
  }, MAX_ELEMENTS) as unknown as Promise<PageStructure>;
}

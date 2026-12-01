// Structured page inventory produced by the `extract` action (PLAN_V2 §5.1).

export interface FieldRecord {
  locator: string;
  label: string | null;
  name: string | null;
  id: string | null;
  tag: "input" | "select" | "textarea";
  type: string; // text, email, password, checkbox, select-one, textarea…
  required: boolean;
  disabled: boolean;
  visible: boolean;
  constraints: {
    pattern?: string;
    min?: string;
    max?: string;
    minLength?: number;
    maxLength?: number;
    step?: string;
    autocomplete?: string;
    multiple?: boolean;
    options?: string[]; // select option labels (values are never recorded)
  };
}

export interface FormRecord {
  id: string; // stable within the page: form id/name or "form-<n>"
  locator: string;
  name: string | null;
  action: string; // absolute URL (the page URL when the attribute is missing)
  method: string; // GET, POST, DIALOG…
  enctype: string | null;
  fields: FieldRecord[];
  hiddenFieldCount: number; // type=hidden inputs (names/values are not recorded)
  submit: { locator: string; label: string | null } | null;
}

export interface ActionElement {
  kind: "link" | "button";
  label: string | null;
  locator: string;
  href?: string; // links: absolute URL
  type?: string; // buttons: submit, button, reset
  formId?: string | null; // button belongs to this form
  visible: boolean;
  global?: boolean; // present on more than half of the pages (nav, footer)
}

export interface PageStructure {
  forms: FormRecord[];
  looseFields: FieldRecord[]; // inputs outside any form (JS-driven search boxes, filters)
  elements: ActionElement[];
  truncated: boolean;
}

export interface ExtractData {
  pages: Record<string, PageStructure & { url: string }>;
  totals: { pages: number; forms: number; fields: number; buttons: number; links: number; globalElements: number };
}

import { extractPageStructure } from "../../extract/dom";
import type { ExtractData, PageStructure } from "../../extract/types";
import { writeMapOutputs } from "../../map/outputs";
import type { ActionDefinition } from "../types";

function elementKey(e: { kind: string; label: string | null; href?: string }): string {
  let href = "";
  if (e.href) {
    try {
      href = new URL(e.href).pathname;
    } catch {
      href = e.href;
    }
  }
  return `${e.kind}|${e.label ?? ""}|${href}`;
}

export const extractAction: ActionDefinition<Record<string, never>, ExtractData> = {
  id: "extract",
  label: "Extract fields, buttons & actions",
  description:
    "On every page: each input, select, textarea, button, link, form and [role=button], with label, type, name, required flag and constraints, plus each form's action and method. Marks navigation elements repeated across pages.",
  category: "Mapping",
  kind: "page-collector",
  risk: "passive",
  dependsOn: ["discover"],
  defaultOptions: {},

  collector(ctx) {
    const pages: ExtractData["pages"] = {};
    return {
      async afterLoad(page, pc) {
        const structure: PageStructure = await extractPageStructure(page);
        pages[pc.pageId] = { url: pc.url, ...structure };
        const fields = structure.forms.reduce((a, f) => a + f.fields.length, 0) + structure.looseFields.length;
        ctx.event("page_extracted", { pageId: pc.pageId, forms: structure.forms.length, fields, elements: structure.elements.length });
      },
      finalize() {
        const ids = Object.keys(pages);
        // Elements present on more than half the pages (nav, footer) are tried once by later
        // actions instead of on every page.
        const counts = new Map<string, number>();
        for (const id of ids) {
          for (const key of new Set(pages[id].elements.map(elementKey))) counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        let globalElements = 0;
        const totals = { pages: ids.length, forms: 0, fields: 0, buttons: 0, links: 0, globalElements: 0 };
        for (const id of ids) {
          const p = pages[id];
          for (const e of p.elements) {
            e.global = ids.length >= 3 && (counts.get(elementKey(e)) ?? 0) > ids.length / 2;
            if (e.kind === "button") totals.buttons++;
            else totals.links++;
          }
          totals.forms += p.forms.length;
          totals.fields += p.forms.reduce((a, f) => a + f.fields.length, 0) + p.looseFields.length;
        }
        for (const key of counts.keys()) if (ids.length >= 3 && counts.get(key)! > ids.length / 2) globalElements++;
        totals.globalElements = globalElements;
        const data: ExtractData = { pages, totals };
        writeMapOutputs(ctx.runDir, data); // enrich graph.json / map files with forms and elements
        return data;
      },
    };
  },

  summarize: (d) => ({
    metrics: [
      { label: "Forms", value: d.totals.forms },
      { label: "Fields", value: d.totals.fields },
      { label: "Buttons", value: d.totals.buttons },
      { label: "Links", value: d.totals.links },
      { label: "Repeated nav/footer elements", value: d.totals.globalElements },
    ],
  }),
};

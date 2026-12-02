// ReportDocument edition rules and markup structure (UI expert, Phase 3).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReportDocument } from "../../src/lib/report/template/ReportDocument";
import type { Edition, ReportModel } from "../../src/lib/report/types";
import { sampleReport, sampleReportReadOnly } from "../fixtures/report/sampleReport";

const render = (model: ReportModel, edition: Edition) =>
  renderToStaticMarkup(createElement(ReportDocument, { model, edition, assetUrl: (p: string) => `/files/${p}` }));

function technicalStrings(model: ReportModel) {
  const ruleIds = new Set<string>();
  const locators = new Set<string>();
  const requests = new Set<string>();
  for (const s of model.sections)
    for (const g of s.findings) {
      ruleIds.add(g.ruleId);
      for (const a of g.affected) {
        if (a.locator) locators.add(a.locator);
        if (a.evidence?.request) requests.add(a.evidence.request);
      }
    }
  for (const p of model.pages) for (const f of p.findings) ruleIds.add(f.ruleId);
  return { ruleIds: [...ruleIds], locators: [...locators], requests: [...requests] };
}

const escape = (s: string) => renderToStaticMarkup(createElement("span", null, s)).replace(/^<span>|<\/span>$/g, "");
const text = (html: string) => html.replace(/<[^>]+>/g, " ");

describe("ReportDocument", () => {
  for (const [name, model] of [
    ["sampleReport", sampleReport],
    ["sampleReportReadOnly", sampleReportReadOnly],
  ] as const) {
    describe(name, () => {
      const client = render(model, "client");
      const technical = render(model, "technical");
      const t = technicalStrings(model);

      it("client edition leaves rule ids, locators, requests and stack traces out of the markup", () => {
        expect(t.ruleIds.length).toBeGreaterThan(0);
        for (const id of t.ruleIds) expect(client).not.toContain(id);
        for (const l of t.locators) expect(client).not.toContain(escape(l));
        for (const r of t.requests) expect(client).not.toContain(escape(r));
        expect(client).not.toMatch(/role=(link|textbox|button)/);
        expect(text(client)).not.toMatch(/\n\s+at \S+:\d+/);
        expect(client).not.toContain(model.run.runId);
        expect(client).not.toContain('id="rd-appendix"');
        for (const a of model.actions) if (a.error) expect(client).not.toContain(escape(a.error));
      });

      it("technical edition shows rule ids, locators, requests and the appendix", () => {
        for (const id of t.ruleIds) expect(technical).toContain(id);
        for (const l of t.locators) expect(technical).toContain(escape(l));
        for (const r of t.requests) expect(technical).toContain(escape(r));
        expect(technical).toContain('id="rd-appendix"');
        expect(technical).toContain(model.run.runId);
      });

      it("has one h1, no skipped heading levels, and captioned tables with scoped headers", () => {
        for (const html of [client, technical]) {
          expect(html.match(/<h1[\s>]/g)?.length).toBe(1);
          const levels = [...html.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
          for (let i = 1; i < levels.length; i++) expect(levels[i] - levels[i - 1]).toBeLessThanOrEqual(1);
          const tables = html.match(/<table[\s>]/g)?.length ?? 0;
          expect(tables).toBeGreaterThan(0);
          expect(html.match(/<caption>/g)?.length).toBe(tables);
          expect(html).not.toMatch(/<th(?=[\s>])(?![^>]*scope=)[^>]*>/);
          const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
          expect(new Set(ids).size).toBe(ids.length);
        }
      });

      it("never shows severity or status by colour alone", () => {
        for (const html of [client, technical]) {
          for (const m of html.matchAll(/<span class="rd-sev rd-sev-(\w+)">([^<]*)<\/span>/g)) expect(m[2]).toBe(m[1]);
          for (const m of html.matchAll(/<span class="rd-tone rd-tone-\w+">([^<]*)<\/span>/g)) expect(m[1].trim()).not.toBe("");
        }
      });

      it("contains no cookie values or secrets", () => {
        for (const html of [client, technical]) expect(html).not.toContain("abc123");
      });
    });
  }

  it("labels an AI-written narrative and shows branding only on the client cover", () => {
    const client = render(sampleReport, "client");
    const technical = render(sampleReport, "technical");
    expect(client).toContain("AI-written summary");
    expect(technical).toContain("AI-written summary");
    expect(client).toContain("Acme Outdoor Co.");
    expect(client).toContain(sampleReport.branding!.logoDataUrl!);
    expect(technical).not.toContain(sampleReport.branding!.logoDataUrl!);
    expect(client).toContain("Production notice");
    expect(render(sampleReportReadOnly, "client")).not.toContain("AI-written");
    expect(render(sampleReportReadOnly, "client")).not.toContain("Production notice");
  });

  it("filters edition-limited visuals", () => {
    expect(render(sampleReport, "client")).not.toContain("Every case run");
    expect(render(sampleReport, "technical")).toContain("Every case run");
  });

  it("is deterministic (safe to hydrate)", () => {
    expect(render(sampleReport, "technical")).toBe(render(sampleReport, "technical"));
  });
});

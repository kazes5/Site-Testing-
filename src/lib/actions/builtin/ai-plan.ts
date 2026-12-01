// ai-plan: the v1 analyzer as an action. Each mapped page's screenshot + elements (plus the
// forms the extract action found, when it ran) go to the LLM, which proposes test cases per
// UI component. A page that fails is recorded on its page plan, never thrown.
import fs from "fs";
import path from "path";
import { AnalyzerProvider, buildTestPlan, llmUnavailableReason, resolveProvider } from "../../analyzer";
import type { ExtractData } from "../../extract/types";
import type { Sitemap } from "../../types";
import type { AiPlanData } from "../results";
import type { ActionDefinition } from "../types";

export interface AiPlanOptions {
  maxPages: number; // LLM calls are paid; analyze at most this many pages
}

export interface AiPlanDeps {
  /** Injected in tests; defaults to the env-configured provider (Anthropic, else OpenRouter). */
  provider?: () => AnalyzerProvider | null;
  isAvailable?: () => { available: boolean; reason?: string };
}

function formsContext(extract: ExtractData | undefined, pageId: string): string | undefined {
  const page = extract?.pages[pageId];
  if (!page?.forms.length) return undefined;
  const lines = page.forms.slice(0, 5).map((f) => {
    const fields = f.fields
      .slice(0, 15)
      .map((x) => `${x.label ?? x.name ?? "?"} (${x.type}${x.required ? ", required" : ""})`)
      .join(", ");
    return `- form ${f.method} ${f.action}: ${fields}${f.submit?.label ? `; submit "${f.submit.label}"` : ""}`;
  });
  return `Forms on this page:\n${lines.join("\n")}`;
}

export function createAiPlanAction(deps: AiPlanDeps = {}): ActionDefinition<AiPlanOptions, AiPlanData> {
  return {
    id: "ai-plan",
    label: "AI-suggested test cases",
    description:
      "Sends each page's screenshot, interactive elements and forms to an LLM (Anthropic by default, OpenRouter as a fallback) to propose test cases per UI component, for review and export.",
    category: "Suite",
    kind: "site",
    risk: "passive",
    dependsOn: ["discover"],
    defaultOptions: { maxPages: 20 },
    isAvailable:
      deps.isAvailable ??
      (() => {
        const reason = llmUnavailableReason();
        return reason ? { available: false, reason } : { available: true };
      }),
    parseOptions(raw) {
      const o = { ...this.defaultOptions, ...((raw as object) ?? {}) } as AiPlanOptions;
      if (!Number.isInteger(o.maxPages) || o.maxPages < 1 || o.maxPages > 200) throw new Error("maxPages must be 1–200");
      return o;
    },

    async run(ctx, opts) {
      const sitemapPath = path.join(ctx.runDir, "sitemap.json");
      if (!fs.existsSync(sitemapPath)) throw new Error("sitemap.json not found — the discover action must run first");
      const sitemap: Sitemap = JSON.parse(fs.readFileSync(sitemapPath, "utf-8"));
      const provider = (deps.provider ?? resolveProvider)();
      if (!provider) throw new Error(llmUnavailableReason() ?? "No LLM provider configured");
      const extract = ctx.artifact<ExtractData>("extract");
      const total = Math.min(sitemap.pages.length, opts.maxPages);
      if (sitemap.pages.length > total) ctx.log("info", `Analyzing the first ${total} of ${sitemap.pages.length} pages (maxPages)`);
      ctx.progress(0, total, `Analyzing pages with ${provider.name} (${provider.model})`);

      const plan = await buildTestPlan(sitemap, {
        provider,
        runDir: ctx.runDir,
        signal: ctx.signal,
        maxPages: opts.maxPages,
        extraContext: (page) => formsContext(extract, page.id),
        onPage: (done, all, page, pagePlan) => {
          const cases = pagePlan.components.reduce((a, c) => a + c.testCases.length, 0);
          if (pagePlan.error) ctx.log("warn", `AI analysis failed for ${page.url}: ${pagePlan.error}`);
          ctx.event("page_analyzed", { pageId: page.id, url: page.url, cases, error: pagePlan.error ?? null });
          ctx.progress(done, all, page.url);
        },
      });
      plan.runId = ctx.runId;
      if (plan.pages.length > 0 && plan.pages.every((p) => p.error)) {
        throw new Error(`AI analysis failed for every page: ${plan.pages[0].error}`);
      }
      return { provider: provider.name, model: provider.model, plan };
    },

    summarize: (d) => {
      const cases = d.plan.pages.flatMap((p) => p.components.flatMap((c) => c.testCases));
      const failed = d.plan.pages.filter((p) => p.error).length;
      return {
        metrics: [
          { label: "Pages analyzed", value: d.plan.pages.length - failed },
          { label: "Pages failed", value: failed, tone: failed ? "warn" : "good" },
          { label: "Components", value: d.plan.pages.reduce((a, p) => a + p.components.length, 0) },
          { label: "Test cases", value: cases.length },
          { label: "Visual cases", value: cases.filter((c) => c.type === "visual").length },
          { label: "Model", value: `${d.provider}: ${d.model}` },
        ],
      };
    },
  };
}

export const aiPlanAction = createAiPlanAction();

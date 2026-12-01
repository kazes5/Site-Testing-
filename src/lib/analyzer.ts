import fs from "fs";
import path from "path";
import Anthropic from "@anthropic-ai/sdk";
import { PageRecord, PagePlan, TestPlan, Sitemap } from "./types";

// v1 analyzer (screenshot + elements → test cases), shared by /api/analyze (/classic) and
// the ai-plan action. Anthropic is the default provider; OpenRouter is the fallback when only
// OPENROUTER_API_KEY is set. The provider is resolved per call, so tests can inject a stub.

/** Default vision model; override with ANTHROPIC_MODEL. */
export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-5";
export const DEFAULT_OPENROUTER_MODEL = "openai/gpt-4o-mini";

/** Environment variables the analyzer reads (process.env by default). */
export type LlmEnv = Record<string, string | undefined>;

export interface LlmRequest {
  system: string;
  text: string;
  imageBase64: string; // PNG
}

export interface AnalyzerProvider {
  name: "anthropic" | "openrouter";
  model: string;
  complete(req: LlmRequest): Promise<string>;
}

export function llmUnavailableReason(env: LlmEnv = process.env): string | null {
  return env.ANTHROPIC_API_KEY || env.OPENROUTER_API_KEY
    ? null
    : "Set ANTHROPIC_API_KEY (or OPENROUTER_API_KEY) in the server environment to enable AI test suggestions.";
}

function anthropicProvider(env: LlmEnv): AnalyzerProvider {
  const model = env.ANTHROPIC_MODEL || DEFAULT_ANTHROPIC_MODEL;
  let client: Anthropic | null = null;
  return {
    name: "anthropic",
    model,
    async complete(req) {
      // Reads ANTHROPIC_API_KEY from env. An org-level admin key (as opposed to a
      // workspace-scoped key) additionally requires ANTHROPIC_WORKSPACE_ID.
      client ??= new Anthropic({
        defaultHeaders: env.ANTHROPIC_WORKSPACE_ID ? { "anthropic-workspace-id": env.ANTHROPIC_WORKSPACE_ID } : undefined,
      });
      const response = await client.messages.create({
        model,
        max_tokens: 16000,
        system: req.system,
        messages: [
          {
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: "image/png", data: req.imageBase64 } },
              { type: "text", text: req.text },
            ],
          },
        ],
      });
      if ((response.stop_reason as string) === "refusal") throw new Error("The model declined to analyze this page");
      const textBlock = response.content.find((b) => b.type === "text");
      return textBlock && "text" in textBlock ? textBlock.text : "{}";
    },
  };
}

function openRouterProvider(env: LlmEnv): AnalyzerProvider {
  const model = env.OPENROUTER_MODEL || DEFAULT_OPENROUTER_MODEL;
  return {
    name: "openrouter",
    model,
    async complete(req) {
      const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "https://github.com/kazes5/site_explorer",
          "X-Title": "Site Explorer",
        },
        body: JSON.stringify({
          model,
          max_tokens: 2000,
          messages: [
            { role: "system", content: req.system },
            {
              role: "user",
              content: [
                { type: "text", text: req.text },
                { type: "image_url", image_url: { url: `data:image/png;base64,${req.imageBase64}` } },
              ],
            },
          ],
        }),
      });
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`OpenRouter ${res.status}: ${body.slice(0, 300)}`);
      }
      const data = await res.json();
      return data.choices?.[0]?.message?.content ?? "{}";
    },
  };
}

/** Anthropic when ANTHROPIC_API_KEY is set, else OpenRouter when OPENROUTER_API_KEY is set, else null. */
export function resolveProvider(env: LlmEnv = process.env): AnalyzerProvider | null {
  if (env.ANTHROPIC_API_KEY) return anthropicProvider(env);
  if (env.OPENROUTER_API_KEY) return openRouterProvider(env);
  return null;
}

const SYSTEM_PROMPT = `You are a QA engineer reviewing a screenshot of a web page and a list of
interactive elements found on it. Identify the visually distinct UI components on the page
(e.g. "Navigation bar", "Hero section", "Signup form", "Product card grid", "Footer") and
propose concrete test cases for each component.

Respond with ONLY valid JSON, no markdown fences, no preamble, matching this shape:
{
  "components": [
    {
      "name": "string",
      "description": "one sentence",
      "testCases": [
        {
          "description": "string",
          "type": "functional" | "visual",
          "steps": ["string", ...],
          "expectedResult": "string",
          "priority": "high" | "medium" | "low"
        }
      ]
    }
  ]
}

Guidelines:
- Ground every test case in an element that actually appears in the provided element list.
- Include at least one "visual" test case per component that has meaningful layout (compare against baseline screenshot).
- Prefer a handful of high-value test cases per component over an exhaustive list.
- Keep steps short and imperative ("Click the 'Sign up' button", "Fill 'Email' with a valid address").
- Put element labels in single quotes so they can be matched to the page.`;

function elementsSummary(page: PageRecord): string {
  return page.elements
    .slice(0, 60) // cap prompt size
    .map((e) => `- [${e.kind}] "${e.text ?? ""}" locator: ${e.locator}`)
    .join("\n");
}

export function promptText(page: PageRecord, extra?: string): string {
  return `Page: ${page.url}\nTitle: ${page.title}\n\nInteractive elements found:\n${elementsSummary(page)}${extra ? `\n\n${extra}` : ""}`;
}

/** Screenshot of a page: the run-relative file when the run folder is known, else the absolute v1 path. */
function screenshotFor(page: PageRecord, runDir?: string): string {
  if (runDir && page.screenshotFile) {
    const p = path.join(runDir, page.screenshotFile);
    if (fs.existsSync(p)) return p;
  }
  return page.screenshotPath;
}

/** Parses the model's JSON reply into a page plan; ids are "<pageId>-tc-<n>", every case included. */
export function parsePagePlan(page: { id: string; url: string }, raw: string): PagePlan {
  const cleaned = raw.replace(/^\s*```(?:json)?\s*|```\s*$/g, "").trim();
  let parsed: { components?: PagePlan["components"] };
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error(`Model returned non-JSON response: ${raw.slice(0, 200)}`);
  }
  let counter = 0;
  const components = (Array.isArray(parsed.components) ? parsed.components : []).map((c) => ({
    name: String(c.name ?? "Component"),
    description: String(c.description ?? ""),
    testCases: (Array.isArray(c.testCases) ? c.testCases : []).map((tc) => ({
      description: String(tc.description ?? ""),
      type: tc.type === "visual" ? ("visual" as const) : ("functional" as const),
      steps: Array.isArray(tc.steps) ? tc.steps.map(String) : [],
      expectedResult: String(tc.expectedResult ?? ""),
      priority: tc.priority === "high" || tc.priority === "low" ? tc.priority : ("medium" as const),
      id: `${page.id}-tc-${++counter}`,
      included: true,
    })),
  }));
  return { pageId: page.id, url: page.url, components };
}

export async function analyzePage(
  page: PageRecord,
  provider: AnalyzerProvider | null = resolveProvider(),
  opts: { runDir?: string; extraContext?: string } = {}
): Promise<PagePlan> {
  if (!provider) throw new Error(llmUnavailableReason() ?? "No LLM provider configured");
  const imageBase64 = fs.readFileSync(screenshotFor(page, opts.runDir)).toString("base64");
  const raw = await provider.complete({ system: SYSTEM_PROMPT, text: promptText(page, opts.extraContext), imageBase64 });
  return parsePagePlan(page, raw);
}

export interface BuildPlanOptions {
  provider?: AnalyzerProvider | null;
  runDir?: string;
  signal?: AbortSignal;
  maxPages?: number;
  /** Extra prompt context per page (e.g. the forms the extract action found). */
  extraContext?(page: PageRecord): string | undefined;
  onPage?(done: number, total: number, page: PageRecord, plan: PagePlan): void;
}

/** Analyzes each page in turn. A page that fails gets `error` on its plan instead of throwing. */
export async function buildTestPlan(sitemap: Sitemap, opts: BuildPlanOptions = {}): Promise<TestPlan> {
  const provider = opts.provider === undefined ? resolveProvider() : opts.provider;
  const pages = sitemap.pages.slice(0, opts.maxPages ?? sitemap.pages.length);
  const plans: PagePlan[] = [];
  for (const page of pages) {
    if (opts.signal?.aborted) throw new Error("Run cancelled");
    let plan: PagePlan;
    try {
      plan = await analyzePage(page, provider, { runDir: opts.runDir, extraContext: opts.extraContext?.(page) });
    } catch (err: any) {
      const message = err?.error?.error?.message ?? err?.message ?? String(err);
      console.error(`[analyze] ${page.id} (${page.url}) failed:`, message);
      plan = { pageId: page.id, url: page.url, components: [], error: message };
    }
    plans.push(plan);
    opts.onPage?.(plans.length, pages.length, page, plan);
  }
  return { runId: sitemap.runId, generatedAt: new Date().toISOString(), pages: plans };
}

/** v1 entry point (/api/analyze): builds the plan and writes <runDir>/test-plan.json. */
export async function analyzeSitemap(sitemap: Sitemap, runDir: string): Promise<TestPlan> {
  const plan = await buildTestPlan(sitemap, { runDir });
  fs.writeFileSync(`${runDir}/test-plan.json`, JSON.stringify(plan, null, 2));
  return plan;
}

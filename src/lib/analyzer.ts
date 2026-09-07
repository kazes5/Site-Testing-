import fs from "fs";
import Anthropic from "@anthropic-ai/sdk";
import { PageRecord, PagePlan, TestPlan, Sitemap } from "./types";

const client = new Anthropic(); // reads ANTHROPIC_API_KEY from env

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
- Keep steps short and imperative ("Click the 'Sign up' button", "Fill email field with a valid address").`;

function elementsSummary(page: PageRecord): string {
  return page.elements
    .slice(0, 60) // cap prompt size
    .map((e) => `- [${e.kind}] "${e.text ?? ""}" locator: ${e.locator}`)
    .join("\n");
}

export async function analyzePage(page: PageRecord): Promise<PagePlan> {
  const imageData = fs.readFileSync(page.screenshotPath).toString("base64");

  const response = await client.messages.create({
    model: "claude-sonnet-5",
    max_tokens: 2000,
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data: imageData } },
          {
            type: "text",
            text: `Page: ${page.url}\nTitle: ${page.title}\n\nInteractive elements found:\n${elementsSummary(
              page
            )}`,
          },
        ],
      },
    ],
  });

  const textBlock = response.content.find((b) => b.type === "text");
  const raw = textBlock && "text" in textBlock ? textBlock.text : "{}";
  const cleaned = raw.replace(/^```json\s*|```$/g, "").trim();

  let parsed: { components: PagePlan["components"] };
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error(`Claude returned non-JSON response: ${raw.slice(0, 200)}`);
  }

  let counter = 0;
  const components = (parsed.components ?? []).map((c) => ({
    ...c,
    testCases: (c.testCases ?? []).map((tc) => ({
      ...tc,
      id: `${page.id}-tc-${++counter}`,
      included: true,
    })),
  }));

  return { pageId: page.id, url: page.url, components };
}

export async function analyzeSitemap(sitemap: Sitemap, runDir: string): Promise<TestPlan> {
  const pages: PagePlan[] = [];
  for (const page of sitemap.pages) {
    try {
      pages.push(await analyzePage(page));
    } catch (err: any) {
      const message = err?.error?.error?.message ?? err?.message ?? String(err);
      console.error(`[analyze] ${page.id} (${page.url}) failed:`, message);
      pages.push({ pageId: page.id, url: page.url, components: [], error: message });
    }
  }
  const plan: TestPlan = { runId: sitemap.runId, generatedAt: new Date().toISOString(), pages };
  fs.writeFileSync(`${runDir}/test-plan.json`, JSON.stringify(plan, null, 2));
  return plan;
}

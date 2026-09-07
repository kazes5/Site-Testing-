export type ElementKind = "link" | "button" | "input" | "form" | "select" | "other";

export interface ElementRecord {
  kind: ElementKind;
  text: string | null;
  locator: string; // Playwright locator string, e.g. role=button[name="Sign up"]
  inputType?: string;
}

export interface PageRecord {
  id: string;
  url: string;
  title: string;
  status: number;
  screenshotPath: string;
  depth: number;
  elements: ElementRecord[];
  links: string[];
}

export interface Sitemap {
  runId: string;
  seedUrl: string;
  crawledAt: string;
  pages: PageRecord[];
}

export interface TestCase {
  id: string;
  description: string;
  type: "functional" | "visual";
  steps: string[];
  expectedResult: string;
  priority: "high" | "medium" | "low";
  included: boolean;
}

export interface ComponentPlan {
  name: string;
  description: string;
  testCases: TestCase[];
}

export interface PagePlan {
  pageId: string;
  url: string;
  components: ComponentPlan[];
  error?: string; // set when the Claude analysis call failed for this page
}

export interface TestPlan {
  runId: string;
  generatedAt: string;
  pages: PagePlan[];
}

// SSE event shapes sent from /api/explore to the browser
export type ExploreEvent =
  | { type: "page_found"; url: string; depth: number }
  | { type: "cookie_banner_dismissed"; url: string }
  | { type: "page_captured"; page: PageRecord }
  | { type: "error"; url: string; message: string }
  | { type: "done"; sitemap: Sitemap };

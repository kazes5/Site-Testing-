import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { urlTemplate } from "@/lib/discovery/urlTemplate";
import { RequestGuard } from "@/lib/safety/requestGuard";
import { STEP_RUNTIME_SOURCE } from "@/lib/suite/runtime/stepRuntime.source";
import { decideRequest, describeLocator, matchUrlTemplate, stepTitle } from "@/lib/suite/runtime/stepRuntime";
import { renderRuntime } from "@/lib/suite/templates";

describe("step runtime", () => {
  it("the copy embedded in exported suites is up to date (run src/lib/suite/runtime/generate.ts)", () => {
    const file = fs.readFileSync(path.join(process.cwd(), "src/lib/suite/runtime/stepRuntime.ts"), "utf-8");
    expect(STEP_RUNTIME_SOURCE).toBe(file);
    const suiteCopy = renderRuntime();
    expect(suiteCopy).toContain('from "@playwright/test"');
    expect(suiteCopy).not.toMatch(/from "playwright"|from "\.\.?\/|from "@\//);
  });

  it("matches URL templates exactly like urlTemplate() builds them", () => {
    const samples = [
      "https://x.test/product/123",
      "https://x.test/product/123/",
      "https://x.test/blog/2024-05-01/hello",
      "https://x.test/u/0f8fad5b-d9cb-469f-a165-70867728950e",
      "https://x.test/c/abcdef0123456789",
      "https://x.test/about",
      "https://x.test/",
      "https://x.test/a/b?x=1#frag",
    ];
    for (const url of samples) expect(matchUrlTemplate(url, urlTemplate(url)), url).toBe(true);
    expect(matchUrlTemplate("https://x.test/product/abc", "/product/:id")).toBe(false);
    expect(matchUrlTemplate("https://x.test/product/12/reviews", "/product/:id")).toBe(false);
    expect(matchUrlTemplate("https://x.test/blog/my-post", "/blog/:slug")).toBe(true); // custom placeholder
    expect(matchUrlTemplate("https://x.test/blog/", "/blog/:slug")).toBe(false);
    expect(matchUrlTemplate("https://x.test/about", "https://other.test/about?q=1")).toBe(true); // path only
    expect(matchUrlTemplate("https://x.test/about", "/contact")).toBe(false);
  });

  it("makes the same request decisions as the app's RequestGuard", async () => {
    const origins = ["https://site.test"];
    const cases: [string, string][] = [
      ["GET", "https://site.test/a"],
      ["HEAD", "https://other.test/a"],
      ["OPTIONS", "https://other.test/a"],
      ["POST", "https://site.test/save"],
      ["PUT", "https://site.test/save"],
      ["DELETE", "https://other.test/x"],
      ["POST", "not a url"],
    ];
    for (const mode of ["read-only", "full"] as const) {
      const guard = new RequestGuard({ mode, origins });
      for (const [m, u] of cases) {
        expect(decideRequest(m, u, mode, origins, false), `${mode} ${m} ${u}`).toEqual(guard.decide(m, u));
        const inside = await guard.allowSubmissions(async () => guard.decide(m, u));
        expect(decideRequest(m, u, mode, origins, true), `${mode} submitting ${m} ${u}`).toEqual(inside);
      }
    }
  });

  it("titles steps for people", () => {
    expect(describeLocator('role=button[name="Send \\"now\\""]')).toBe('button "Send "now""');
    expect(describeLocator('internal:label="Email"i')).toBe('field "Email"');
    expect(stepTitle({ op: "fill", locator: "#su-pw", value: "hunter22" })).toBe('Fill #su-pw with "••••••"');
    expect(stepTitle({ op: "fill", locator: "#email", value: "" })).toBe("Clear #email");
    expect(stepTitle({ op: "goto", url: "https://x.test/a/b?c=1" })).toBe("Open /a/b?c=1");
    expect(stepTitle({ op: "expectNoRequest", method: "post", urlPattern: "/signup" })).toBe("No POST request to /signup");
  });
});

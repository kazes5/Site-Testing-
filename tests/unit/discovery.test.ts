import zlib from "zlib";
import { describe, expect, it } from "vitest";
import { countDisallowRules, isAllowedByRobots, parseRobots } from "@/lib/discovery/robots";
import { collectSitemapUrls, parseSitemap } from "@/lib/discovery/sitemap";
import { urlTemplate } from "@/lib/discovery/urlTemplate";

describe("robots.txt", () => {
  const rules = parseRobots(`
# comment
User-agent: badbot
Disallow: /

User-agent: *
Disallow: /private
Disallow: /*.pdf$
Allow: /private/public
Disallow:
Sitemap: https://x.com/sitemap_index.xml
`);

  it("collects sitemaps and the wildcard group", () => {
    expect(rules.sitemaps).toEqual(["https://x.com/sitemap_index.xml"]);
    expect(countDisallowRules(rules)).toBe(2);
  });

  it("applies longest match, Allow on ties, wildcards and $ anchors", () => {
    expect(isAllowedByRobots(rules, "/about")).toBe(true);
    expect(isAllowedByRobots(rules, "/private/secret")).toBe(false);
    expect(isAllowedByRobots(rules, "/private/public/page")).toBe(true);
    expect(isAllowedByRobots(rules, "/files/report.pdf")).toBe(false);
    expect(isAllowedByRobots(rules, "/files/report.pdf?x=1")).toBe(true);
  });

  it("uses an agent-specific group when one matches", () => {
    expect(isAllowedByRobots(rules, "/about", "BadBot/1.0")).toBe(false);
  });

  it("allows everything when there is no group", () => {
    expect(isAllowedByRobots(parseRobots(""), "/anything")).toBe(true);
  });
});

describe("sitemap.xml", () => {
  it("parses urlsets, indexes, entities and CDATA", () => {
    expect(parseSitemap("<urlset><url><loc> https://x.com/a?b=1&amp;c=2 </loc></url><url><loc><![CDATA[https://x.com/b]]></loc></url></urlset>")).toEqual({
      kind: "urlset",
      locs: ["https://x.com/a?b=1&c=2", "https://x.com/b"],
    });
    expect(parseSitemap("<sitemapindex><sitemap><loc>https://x.com/s1.xml</loc></sitemap></sitemapindex>").kind).toBe("index");
  });

  it("follows indexes, gunzips, dedupes and caps", async () => {
    const files: Record<string, { status: number; body: Buffer }> = {
      "https://x.com/index.xml": { status: 200, body: Buffer.from("<sitemapindex><sitemap><loc>https://x.com/a.xml.gz</loc></sitemap><sitemap><loc>https://x.com/missing.xml</loc></sitemap></sitemapindex>") },
      "https://x.com/a.xml.gz": { status: 200, body: zlib.gzipSync("<urlset><url><loc>https://x.com/1</loc></url><url><loc>https://x.com/2</loc></url><url><loc>https://x.com/1</loc></url></urlset>") },
      "https://x.com/missing.xml": { status: 404, body: Buffer.from("") },
    };
    const fetcher = async (url: string) => ({ ...(files[url] ?? { status: 404, body: Buffer.from("") }), contentType: "" });
    const r = await collectSitemapUrls(["https://x.com/index.xml"], fetcher);
    expect(r.urls).toEqual(["https://x.com/1", "https://x.com/2"]);
    expect(r.files.map((f) => [f.kind, f.count])).toEqual([["index", 2], ["urlset", 3], ["error", 0]]);
    const capped = await collectSitemapUrls(["https://x.com/index.xml"], fetcher, { maxUrls: 1 });
    expect(capped).toMatchObject({ urls: ["https://x.com/1"], truncated: true });
  });
});

describe("URL templates", () => {
  it("collapses identifier segments only", () => {
    expect(urlTemplate("https://x.com/product/123?ref=a")).toBe("/product/:id");
    expect(urlTemplate("https://x.com/u/3f2b8c1e-1d2a-4c5b-9e8f-0a1b2c3d4e5f/edit")).toBe("/u/:uuid/edit");
    expect(urlTemplate("https://x.com/blog/2026-11-30/hello-world")).toBe("/blog/:date/hello-world");
    expect(urlTemplate("https://x.com/c/9f86d081884c7d659a2f")).toBe("/c/:hash");
    expect(urlTemplate("https://x.com/about-us/")).toBe("/about-us");
    expect(urlTemplate("https://x.com/")).toBe("/");
    expect(urlTemplate("https://x.com/decade")).toBe("/decade"); // hex-looking word without digits
  });
});

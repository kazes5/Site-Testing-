// renderReportHtml's image pipeline, independent of the real template: a stand-in template
// asks for screenshots, the site-map image and some URLs it must never get.
import fs from "fs";
import os from "os";
import path from "path";
import { createElement } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ReportDocumentProps } from "@/lib/report/template/ReportDocument";
import { renderReportHtml } from "@/lib/report/render/html";
import { BLANK_IMAGE } from "@/lib/report/render/assets";
import { makePng, sampleModel, writeRunFolder } from "./reportRenderSample";

vi.mock("@/lib/report/template/ReportDocument", () => ({
  ReportDocument: ({ model, edition, assetUrl }: ReportDocumentProps) =>
    createElement(
      "article",
      { className: "report-doc", "data-edition": edition },
      createElement("img", { alt: "map", src: assetUrl(model.siteMap.graphImage!) }),
      ...model.pages.map((p) => createElement("img", { key: p.pageId, alt: p.pageId, src: assetUrl(p.screenshot!) })),
      createElement("img", { alt: "again", src: assetUrl(model.pages[0].screenshot!) }),
      createElement("img", { alt: "remote", src: assetUrl("https://evil.example/track.png") }),
      createElement("img", { alt: "escape", src: assetUrl("../../../etc/passwd") }),
      createElement("div", { style: { backgroundImage: `url(${assetUrl("screenshots/home.png")})` } })
    ),
}));

let root = "";
let runDir = "";
const runId = "run-1700000000000-assets";

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "se-assets-"));
  runDir = writeRunFolder(root, runId, { pages: 3 });
  fs.mkdirSync(path.join(runDir, "report"), { recursive: true });
  fs.writeFileSync(path.join(runDir, "report", "site-map.png"), makePng(800, 400));
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("renderReportHtml images", () => {
  it("embeds every asset the template asks for as a data URI and nothing else", async () => {
    const html = await renderReportHtml(sampleModel({ runId, pages: 3 }), "technical", { runDir });
    expect(html).not.toContain("__se_report_asset_");
    expect(html).not.toContain("evil.example");
    expect(html).not.toContain("passwd");
    const srcs = Array.from(html.matchAll(/<img[^>]*src="([^"]*)"/g)).map((m) => m[1]);
    expect(srcs).toHaveLength(7);
    expect(srcs[0].startsWith("data:image/png;base64,")).toBe(true); // diagram stays PNG
    for (const s of srcs.slice(1, 5)) expect(s.startsWith("data:image/jpeg;base64,")).toBe(true); // screenshots → JPEG
    expect(srcs[4]).toBe(srcs[1]); // same file, same data URI
    expect(srcs[5]).toBe(BLANK_IMAGE);
    expect(srcs[6]).toBe(BLANK_IMAGE);
    expect(html).toMatch(/background-image:url\(data:image\/jpeg;base64,/);
    // Downscaled and cropped: each embedded screenshot is far smaller than the 1280×3000 source,
    // even for this deliberately noisy test image (real screenshots compress much better).
    const source = fs.statSync(path.join(runDir, "screenshots", "home.png")).size;
    expect(Buffer.from(srcs[1].split(",")[1], "base64").length).toBeLessThan(source / 2);
  }, 60_000);
});

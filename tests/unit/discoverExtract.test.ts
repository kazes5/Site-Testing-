import fs from "fs";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRegistry } from "@/lib/runs";
import { RunManager } from "@/lib/runs/runManager";
import { readRunState } from "@/lib/runs/runStore";
import type { ExtractData } from "@/lib/extract/types";
import type { SiteGraph } from "@/lib/map/graph";
import type { Sitemap } from "@/lib/types";
import { startFixtureSite, FixtureSite } from "../fixtures/site";
import { useTempDataDir } from "./helpers";

let site: FixtureSite;
let runDir = "";
let runId = "";
let manager: RunManager;

beforeAll(async () => {
  site = await startFixtureSite();
  useTempDataDir();
  manager = new RunManager({ registry: createRegistry() });
  const state = manager.createRun({
    url: site.url,
    actions: [{ id: "extract" }, { id: "discover", options: { maxPerTemplate: 3 } }],
    settings: { maxPages: 30, maxDepth: 3 },
    attestation: true,
  });
  runId = state.runId;
  runDir = path.join(process.env.SE_DATA_DIR!, "runs", runId);
  await manager.idle();
}, 120_000);

afterAll(() => site?.close());

const read = <T,>(rel: string): T => JSON.parse(fs.readFileSync(path.join(runDir, rel), "utf-8"));

describe("discover + extract on the fixture site", () => {
  it("completes both actions", () => {
    const state = readRunState(runId)!;
    expect(state.actions.map((a) => [a.id, a.status])).toEqual([
      ["discover", "succeeded"],
      ["extract", "succeeded"],
    ]);
    expect(state.status).toBe("completed");
  });

  it("finds pages via robots/sitemap (gzipped index), links and JavaScript, and respects limits", () => {
    const sitemap = read<Sitemap>("sitemap.json");
    const byPath = new Map(sitemap.pages.map((p) => [new URL(p.url).pathname + new URL(p.url).search, p]));
    expect(byPath.get("/orphan")?.foundVia).toEqual(["sitemap"]);
    expect(byPath.get("/about")?.foundVia?.sort()).toEqual(["link", "sitemap"]);
    expect(byPath.get("/js-only")?.foundVia).toEqual(["link"]);
    expect(byPath.get("/js-only")?.discoveredFrom).toBe("home");
    expect(byPath.has("/private/secret")).toBe(false);
    expect(sitemap.skipped?.find((s) => s.url.endsWith("/private/secret"))?.reason).toBe("robots");
    expect([...byPath.keys()].filter((p) => p.startsWith("/product/"))).toHaveLength(3);
    expect(sitemap.skipped?.filter((s) => s.reason === "template-limit")).toHaveLength(5);
    expect(sitemap.discovery?.robots).toMatchObject({ found: true, disallowRules: 1, respected: true });
    expect(sitemap.discovery?.sitemapUrls).toBe(5); // 3 same-site from the index + 2 from /sitemap.xml
    // page ids stay unique even when two URLs slug the same (/about and /about?x=1&y=2)
    expect(new Set(sitemap.pages.map((p) => p.id)).size).toBe(sitemap.pages.length);
    expect(byPath.get("/about?x=1&y=2")?.id).toBe("about-2");
    expect(site.requests).not.toContain("GET /private/secret");
  });

  it("extracts form fields with labels, types, required flags and constraints", () => {
    const extract = read<{ data: ExtractData }>("actions/extract/result.json").data;
    const contact = Object.values(extract.pages).find((p) => p.url.endsWith("/contact"))!;
    expect(contact.forms).toHaveLength(1);
    const form = contact.forms[0];
    expect(form).toMatchObject({ id: "contact", locator: "#contact", method: "POST", hiddenFieldCount: 1 });
    expect(form.action).toMatch(/\/contact\/send$/);
    expect(form.submit).toEqual({ locator: 'role=button[name="Send message"]', label: "Send message" });
    const f = Object.fromEntries(form.fields.map((x) => [x.name, x]));
    expect(Object.keys(f)).toEqual(["name", "email", "age", "topic", "message", "zip"]);
    expect(f.name).toMatchObject({ label: "Full name", type: "text", required: true, locator: "#name", constraints: { minLength: 2, maxLength: 80 } });
    expect(f.email).toMatchObject({ label: "Email", type: "email", required: true, locator: 'input[name="email"]', constraints: { autocomplete: "email" } });
    expect(f.age.constraints).toEqual({ min: "18", max: "120" });
    expect(f.topic).toMatchObject({ tag: "select", type: "select-one", constraints: { options: ["Choose…", "Sales", "Help"] } });
    expect(f.message).toMatchObject({ label: "Message", type: "textarea", constraints: { maxLength: 500 } });
    expect(f.zip).toMatchObject({ label: "Postcode", constraints: { pattern: "[0-9]{5}" } });
    expect(JSON.stringify(extract)).not.toContain("tok123"); // hidden field values never recorded
  });

  it("records inputs outside forms, role=button elements and repeated navigation", () => {
    const extract = read<{ data: ExtractData }>("actions/extract/result.json").data;
    const search = Object.values(extract.pages).find((p) => p.url.endsWith("/search"))!;
    expect(search.looseFields).toEqual([expect.objectContaining({ label: "Search the site", type: "search" })]);
    expect(search.elements.find((e) => e.kind === "button")).toMatchObject({ label: "Go", locator: 'role=button[name="Go"]' });
    const home = Object.values(extract.pages).find((p) => new URL(p.url).pathname === "/")!;
    expect(home.elements.find((e) => e.label === "About")?.global).toBe(true);
    expect(home.elements.find((e) => e.label === "Rendered by JS")?.global).toBe(false);
    expect(extract.totals.forms).toBe(1);
  });

  it("writes graph.json (with forms), map.mmd and map.dot", () => {
    const graph = read<SiteGraph>("graph.json");
    expect(graph.stats.forms).toBe(1);
    expect(graph.nodes.find((n) => n.path === "/contact")!.forms[0].fields).toHaveLength(6);
    expect(graph.edges.some((e) => e.global)).toBe(true);
    expect(fs.readFileSync(path.join(runDir, "map.mmd"), "utf-8")).toMatch(/^flowchart LR/);
    expect(fs.readFileSync(path.join(runDir, "map.dot"), "utf-8")).toMatch(/^digraph site/);
    const discover = read<{ summary: { metrics: { label: string; value: unknown }[] } }>("actions/discover/result.json");
    expect(discover.summary.metrics.find((m) => m.label === "Found in sitemap")!.value).toBe(4);
  });

  it("streams crawl events through the run's event log", () => {
    const events = manager.eventLog(runId).readSince(0);
    const captured = events.filter((e) => e.type === "action_event" && e.name === "page_captured");
    expect(captured.length).toBeGreaterThan(5);
    expect(JSON.stringify(captured[0])).not.toContain("screenshotPath");
    expect(events.some((e) => e.type === "action_event" && e.name === "page_extracted")).toBe(true);
  });
});

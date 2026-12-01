import path from "path";
import fs from "fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRegistry } from "@/lib/runs";
import { RunManager } from "@/lib/runs/runManager";
import { readRunState } from "@/lib/runs/runStore";
import type { Sitemap } from "@/lib/types";
import { startFixtureSite, FixtureSite } from "../fixtures/site";
import { useTempDataDir } from "./helpers";

let site: FixtureSite;
beforeAll(async () => {
  site = await startFixtureSite();
});
afterAll(() => site?.close());

describe("passive crawl never follows dangerous links", () => {
  it("skips 'Sign out' (/qa/logout) and records it as dangerous", async () => {
    useTempDataDir();
    const manager = new RunManager({ registry: createRegistry() });
    const { runId } = manager.createRun({
      url: `${site.url}qa/`,
      actions: [{ id: "discover", options: { useSitemap: false } }],
      settings: { maxPages: 30, maxDepth: 3 },
      attestation: true,
    });
    await manager.idle();
    expect(readRunState(runId)!.status).toBe("completed");
    const sitemap: Sitemap = JSON.parse(fs.readFileSync(path.join(process.env.SE_DATA_DIR!, "runs", runId, "sitemap.json"), "utf-8"));
    expect(sitemap.pages.some((p) => p.url.endsWith("/qa/account"))).toBe(true); // the page itself is fine to visit
    expect(sitemap.pages.some((p) => p.url.endsWith("/qa/logout"))).toBe(false);
    expect(sitemap.skipped?.find((s) => s.url.endsWith("/qa/logout"))).toMatchObject({ reason: "dangerous", detail: "logout" });
    expect(site.dangerousHits).toEqual([]);
    expect(site.mutations).toEqual([]);
    const events = manager.eventLog(runId).readSince(0);
    expect(events.some((e) => e.type === "action_skipped_dangerous" && e.locator?.endsWith("/qa/logout"))).toBe(true);
  }, 120_000);
});

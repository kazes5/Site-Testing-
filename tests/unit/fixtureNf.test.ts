// The /qa/nf/ fixture section (Phase 5 non-functional ground truth).
import { describe, expect, it } from "vitest";
import { startFixtureSite } from "../fixtures/site";

describe("fixture /qa/nf/", () => {
  it("serves the /qa/nf/ section with its ground truth", async () => {
    const site = await startFixtureSite();
    try {
      const get = (p: string) => fetch(site.url + p.replace(/^\//, ""));
      expect(await (await get("/qa/nf/")).text()).toMatch(/qa\/nf\/a11y[\s\S]*qa\/nf\/wide/);
      const t0 = Date.now();
      await (await get("/qa/nf/slow")).text();
      expect(Date.now() - t0).toBeGreaterThanOrEqual(1100);
      expect((await (await get("/qa/nf/heavy.js")).arrayBuffer()).byteLength).toBe(2_200_000);
      const png = await get("/qa/nf/pixel.png");
      expect(png.headers.get("content-type")).toBe("image/png");
      expect(await (await get("/qa/nf/changing")).text()).toContain("#2a6");
      site.setVisualVariant("b");
      expect(await (await get("/qa/nf/changing")).text()).toContain("#c33");
      expect(await (await get("/qa/")).text()).not.toContain("/qa/nf/");
    } finally {
      await site.close();
    }
  });
});

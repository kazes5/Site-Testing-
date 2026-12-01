// Acceptance: links (site action) against the /qa/ ground truth.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LinkCheck, LinksData } from "@/lib/actions/results";
import { actionStatuses, findingsByRule, QaEnv, QaRun, ResultFile, runQa, samePath, startQaEnv } from "./helpers";

const DEAD = "http://127.0.0.1:1/dead";

let env: QaEnv;
let run: QaRun; // default options
let runExt: QaRun; // checkExternal: true
let links: ResultFile<LinksData>;
let linksExt: ResultFile<LinksData>;

beforeAll(async () => {
  env = await startQaEnv();
  run = await runQa(env, ["links"]);
  links = run.result<LinksData>("links");
  runExt = await runQa(env, [{ id: "links", options: { checkExternal: true } }]);
  linksExt = runExt.result<LinksData>("links");
});
afterAll(() => env?.close());

const linkTo = (data: LinksData, p: string): LinkCheck => {
  const l = data.links.find((x) => !x.external && samePath(x.url, p));
  if (!l) throw new Error(`no LinkCheck for ${p} (links: ${data.links.map((x) => x.url).join(", ")})`);
  return l;
};

describe("links", () => {
  it("runs after discover + extract and succeeds", () => {
    expect(actionStatuses(run.state)).toMatchObject({ discover: "succeeded", extract: "succeeded", links: "succeeded" });
    expect(env.registry.get("links")).toMatchObject({ kind: "site", risk: "passive" });
    expect([...env.registry.get("links")!.dependsOn].sort()).toEqual(["discover", "extract"]);
  });

  it("404 and 500 links are broken, found on the broken-links page", () => {
    const brokenLinksPage = run.pageIdOf("/qa/broken-links")!;
    expect(brokenLinksPage).toBeTruthy();
    const missing = linkTo(links.data, "/qa/missing");
    expect(missing).toMatchObject({ external: false, status: 404, ok: false });
    expect(missing.foundOn).toContain(brokenLinksPage);
    const err = linkTo(links.data, "/qa/server-error");
    expect(err).toMatchObject({ external: false, status: 500, ok: false });
    expect(err.foundOn).toContain(brokenLinksPage);
    // each broken link has a finding naming the URL
    for (const p of ["/qa/missing", "/qa/server-error"]) {
      const f = links.findings.filter((x) => JSON.stringify(x).includes(p) && x.ruleId !== "links:redirect-chain");
      expect(f.length, p).toBeGreaterThan(0);
      expect(["critical", "serious", "moderate"]).toContain(f[0].severity);
      expect(f[0].recommendation.length).toBeGreaterThan(10);
    }
  });

  it("redirect chain of 2 hops ending at /qa/target → links:redirect-chain", () => {
    const old = linkTo(links.data, "/qa/old");
    expect(old.redirectChain).toHaveLength(2);
    expect(old.redirectChain.map((u) => new URL(u, env.site.url).pathname)).toEqual(["/qa/old", "/qa/older"]);
    expect(old.finalUrl && new URL(old.finalUrl, env.site.url).pathname).toBe("/qa/target");
    expect(old.status).toBe(200);
    expect(old.ok).toBe(true);
    const f = findingsByRule(links.findings, "links:redirect-chain");
    expect(f).toHaveLength(1);
    expect(JSON.stringify(f[0])).toContain("/qa/old");
    // the direct link to /qa/target is fine
    expect(linkTo(links.data, "/qa/target")).toMatchObject({ ok: true, status: 200, redirectChain: [] });
  });

  it("external links are not checked by default", () => {
    expect(links.data.checkExternal).toBe(false);
    const dead = links.data.links.find((l) => l.url === DEAD || l.url.startsWith("http://127.0.0.1:1/"));
    if (dead) expect(dead).toMatchObject({ external: true, checkedWith: "skipped" });
    expect(links.data.links.filter((l) => l.external && !l.ok && l.checkedWith !== "skipped")).toEqual([]);
    expect(links.findings.some((f) => JSON.stringify(f).includes("127.0.0.1:1/"))).toBe(false);
  });

  it("checkExternal: true reports the dead external link as broken", () => {
    expect(linksExt.data.checkExternal).toBe(true);
    const dead = linksExt.data.links.find((l) => l.url.startsWith("http://127.0.0.1:1/"));
    expect(dead).toBeTruthy();
    expect(dead).toMatchObject({ external: true, ok: false, status: null });
    expect(dead!.error).toBeTruthy();
    expect(["HEAD", "GET"]).toContain(dead!.checkedWith);
    expect(dead!.foundOn).toContain(runExt.pageIdOf("/qa/broken-links"));
    expect(linksExt.findings.some((f) => JSON.stringify(f).includes("127.0.0.1:1/dead"))).toBe(true);
    expect(linksExt.data.broken).toBe(links.data.broken + 1);
  });

  it("mailto and fragment links are ignored", () => {
    for (const data of [links.data, linksExt.data]) {
      expect(data.links.filter((l) => /^mailto:/i.test(l.url))).toEqual([]);
      expect(data.links.filter((l) => l.url.includes("#top"))).toEqual([]);
    }
  });

  it("totals match the link list (2 broken internal links, ≥1 redirect)", () => {
    const d = links.data;
    expect(d.checked).toBe(d.links.filter((l) => l.checkedWith !== "skipped").length);
    expect(d.broken).toBe(d.links.filter((l) => !l.ok && l.checkedWith !== "skipped").length);
    expect(d.broken).toBe(2);
    expect(d.links.filter((l) => !l.ok && l.checkedWith !== "skipped").map((l) => new URL(l.url).pathname).sort()).toEqual(["/qa/missing", "/qa/server-error"]);
    expect(d.redirects).toBeGreaterThanOrEqual(1);
    // unique URLs
    expect(new Set(d.links.map((l) => l.url)).size).toBe(d.links.length);
  });

  it("is passive: sends no mutating request", () => {
    expect(env.site.mutations).toEqual([]);
  });

  it("never requests the dangerous Sign out link (/qa/logout)", () => {
    // the crawl skips it (reason "dangerous"); the link checker must not request it either
    expect(env.site.dangerousHits).toEqual([]);
    for (const data of [links.data, linksExt.data]) {
      const logout = data.links.find((l) => samePath(l.url, "/qa/logout"));
      if (logout) expect(logout.checkedWith).toBe("skipped");
    }
  });
});

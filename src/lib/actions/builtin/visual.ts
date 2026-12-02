// visual: a page collector on discover. Takes a masked full-page screenshot of every page
// during the crawl and compares it with the same page in a baseline run (the latest earlier
// run of the same site whose visual action succeeded, or the run named in baselineRunId)
// using pixelmatch. The first run creates the baseline. Pure logic: src/lib/checks/visual.ts.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { VisualData, VisualPage } from "../results";
import { compareToBaseline, diffImages, pageKey, pickBaseline, visualFindings } from "../../checks/visual";
import { isValidRunId, runDir } from "../../runs/paths";
import { listRunStates, readRunState } from "../../runs/runStore";
import { redactUrl } from "../../safety/redact";
import type { ActionDefinition } from "../types";

export interface VisualOptions {
  baselineRunId: string;
  threshold: number;
  maxDiffRatio: number;
  maskSelectors: string[];
}

const fileFor = (key: string) => `${crypto.createHash("sha1").update(key).digest("hex").slice(0, 12)}.png`;
const rel = (...parts: string[]) => parts.join("/");

export const visualAction: ActionDefinition<VisualOptions, VisualData> = {
  id: "visual",
  label: "Visual regression",
  description:
    "Screenshots every mapped page during the crawl and compares it pixel by pixel with the same page in an earlier run of the site (the baseline). Shows baseline, current and difference side by side. The first run creates the baseline; mask areas that change on every load with maskSelectors.",
  category: "Non-functional",
  kind: "page-collector",
  risk: "passive",
  dependsOn: ["discover"],
  defaultOptions: { baselineRunId: "", threshold: 0.1, maxDiffRatio: 0.01, maskSelectors: [] },
  parseOptions(raw) {
    const o = { ...this.defaultOptions, ...((raw as object) ?? {}) } as VisualOptions;
    if (typeof o.baselineRunId !== "string" || (o.baselineRunId !== "" && !isValidRunId(o.baselineRunId))) throw new Error("baselineRunId must be empty or a run id");
    if (typeof o.threshold !== "number" || o.threshold < 0 || o.threshold > 1) throw new Error("threshold must be 0–1");
    if (typeof o.maxDiffRatio !== "number" || o.maxDiffRatio < 0 || o.maxDiffRatio > 1) throw new Error("maxDiffRatio must be 0–1");
    if (!Array.isArray(o.maskSelectors) || !o.maskSelectors.every((s) => typeof s === "string")) throw new Error("maskSelectors must be a list of CSS selectors");
    return o;
  },

  collector(ctx, opts) {
    const shotsDir = path.join(ctx.actionDir, "shots");
    const diffsDir = path.join(ctx.actionDir, "diffs");
    const shots: { key: string; url: string; pageId: string; file: string }[] = [];
    const errors: VisualPage[] = [];

    return {
      async afterLoad(page, pc) {
        const url = redactUrl(pc.url);
        const key = pageKey(pc.url);
        if (shots.some((s) => s.key === key)) return;
        try {
          fs.mkdirSync(shotsDir, { recursive: true });
          await page.evaluate("document.activeElement && document.activeElement.blur && document.activeElement.blur(); window.scrollTo(0, 0)");
          const file = fileFor(key);
          await page.screenshot({
            path: path.join(shotsDir, file),
            fullPage: true,
            animations: "disabled",
            caret: "hide",
            mask: opts.maskSelectors.map((s) => page.locator(s)),
          });
          shots.push({ key, url, pageId: pc.pageId, file });
        } catch (err) {
          const error = (err instanceof Error ? err.message : String(err)).split("\n")[0].slice(0, 300);
          errors.push({ key, pageId: pc.pageId, url, status: "error", error });
          ctx.log("warn", `Visual screenshot failed on ${url}: ${error}`);
        }
      },

      finalize() {
        const runs = listRunStates().map((r) => ({
          runId: r.runId,
          url: r.url,
          createdAt: r.createdAt,
          visualSucceeded: r.actions.some((a) => a.id === "visual" && a.status === "succeeded"),
        }));
        const createdAt = readRunState(ctx.runId)?.createdAt ?? new Date().toISOString();
        const baselineRunId = pickBaseline(runs, { runId: ctx.runId, url: ctx.url, createdAt }, opts.baselineRunId || undefined);

        let baseline: { key: string; url: string; file: string }[] | null = null;
        if (baselineRunId) {
          try {
            const res = JSON.parse(fs.readFileSync(path.join(runDir(baselineRunId), "actions", "visual", "result.json"), "utf-8"));
            baseline = ((res.data?.pages ?? []) as VisualPage[])
              .filter((p) => p.current)
              .map((p) => ({ key: p.key, url: p.url, file: path.basename(p.current!) }));
          } catch (err) {
            throw new Error(`Could not read the baseline run ${baselineRunId}: ${err instanceof Error ? err.message : String(err)}`);
          }
        }

        const diffs = new Map<string, Buffer>();
        const baseShots = baselineRunId ? path.join(runDir(baselineRunId), "actions", "visual", "shots") : "";
        const compared = compareToBaseline(
          shots,
          baseline,
          (cur, base) => {
            const r = diffImages(fs.readFileSync(path.join(shotsDir, cur)), fs.readFileSync(path.join(baseShots, base)), opts.threshold);
            diffs.set(cur, r.diffPng);
            return r;
          },
          opts.maxDiffRatio
        );

        const pages: VisualPage[] = compared.map((p) => {
          const out: VisualPage = { ...p, ...(p.current ? { current: rel("actions", "visual", "shots", p.current) } : {}) };
          if ((p.status === "changed" || p.status === "size-changed") && p.current && diffs.has(p.current)) {
            fs.mkdirSync(diffsDir, { recursive: true });
            fs.writeFileSync(path.join(diffsDir, p.current), diffs.get(p.current)!);
            out.diff = rel("actions", "visual", "diffs", p.current);
          }
          return out;
        });
        pages.push(...errors);

        for (const f of visualFindings(pages)) ctx.finding(f);
        return { baselineRunId, threshold: opts.threshold, maxDiffRatio: opts.maxDiffRatio, pages };
      },
    };
  },

  summarize(d) {
    const count = (s: VisualPage["status"]) => d.pages.filter((p) => p.status === s).length;
    const changed = count("changed") + count("size-changed");
    const compared = changed + count("unchanged");
    return {
      score: d.baselineRunId && compared ? Math.round((count("unchanged") / compared) * 100) : undefined,
      metrics: [
        { label: "Baseline", value: d.baselineRunId ?? "created now" },
        { label: "Changed pages", value: changed, tone: changed ? "warn" : "good" },
        { label: "Unchanged", value: count("unchanged") },
      ],
    };
  },
};

// Pure logic for the visual action: page keys, pixel diffs (pngjs + pixelmatch), picking
// the baseline run and classifying each page against it.
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import type { VisualPage } from "../actions/results";
import type { FindingInput } from "../actions/types";

/** Path + search, no fragment, no trailing slash (same idea as the link normaliser). */
export function pageKey(url: string): string {
  try {
    const u = new URL(url);
    const p = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : u.pathname;
    return `${p}${u.search}`;
  } catch {
    return url;
  }
}

function crop(img: PNG, w: number, h: number): Buffer {
  if (img.width === w && img.height === h) return img.data;
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) img.data.copy(out, y * w * 4, y * img.width * 4, y * img.width * 4 + w * 4);
  return out;
}

/**
 * Compares the shared top-left area; pixels outside it (when sizes differ) count as
 * different. Ratio = (differing shared pixels + pixels outside) ÷ pixels of the larger image.
 */
export function diffImages(a: Buffer, b: Buffer, threshold: number): { diffRatio: number; sizeChanged: boolean; diffPng: Buffer } {
  const A = PNG.sync.read(a);
  const B = PNG.sync.read(b);
  const w = Math.min(A.width, B.width);
  const h = Math.min(A.height, B.height);
  const out = new PNG({ width: w, height: h });
  const differing = w && h ? pixelmatch(crop(A, w, h), crop(B, w, h), out.data, w, h, { threshold }) : 0;
  const larger = Math.max(A.width * A.height, B.width * B.height);
  const outside = larger - w * h;
  const sizeChanged = A.width !== B.width || A.height !== B.height;
  return { diffRatio: larger ? (differing + outside) / larger : 0, sizeChanged, diffPng: PNG.sync.write(out) };
}

export function pickBaseline(
  runs: { runId: string; url: string; createdAt: string; visualSucceeded: boolean }[],
  current: { runId: string; url: string; createdAt: string },
  explicit?: string
): string | null {
  const origin = (u: string) => {
    try {
      return new URL(u).origin;
    } catch {
      return null;
    }
  };
  const candidates = runs
    .filter((r) => r.runId !== current.runId && r.visualSucceeded && origin(r.url) === origin(current.url))
    .filter((r) => explicit || r.createdAt < current.createdAt)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  if (explicit) {
    if (!candidates.some((r) => r.runId === explicit)) throw new Error(`Baseline run ${explicit} not found for this site`);
    return explicit;
  }
  return candidates[0]?.runId ?? null;
}

export function compareToBaseline(
  current: { key: string; url: string; pageId: string; file: string }[],
  baseline: { key: string; url: string; file: string }[] | null,
  diff: (cur: string, base: string) => { diffRatio: number; sizeChanged: boolean },
  maxDiffRatio: number
): VisualPage[] {
  if (!baseline) return current.map((c) => ({ key: c.key, pageId: c.pageId, url: c.url, status: "baseline-created", current: c.file }));
  const base = new Map(baseline.map((b) => [b.key, b]));
  const out: VisualPage[] = current.map((c) => {
    const b = base.get(c.key);
    if (!b) return { key: c.key, pageId: c.pageId, url: c.url, status: "new-page", current: c.file };
    try {
      const r = diff(c.file, b.file);
      const status = r.sizeChanged ? "size-changed" : r.diffRatio > maxDiffRatio ? "changed" : "unchanged";
      return { key: c.key, pageId: c.pageId, url: c.url, status, diffRatio: r.diffRatio, current: c.file, baseline: b.file };
    } catch (err) {
      return { key: c.key, pageId: c.pageId, url: c.url, status: "error", current: c.file, baseline: b.file, error: err instanceof Error ? err.message : String(err) };
    }
  });
  const seen = new Set(current.map((c) => c.key));
  for (const b of baseline) if (!seen.has(b.key)) out.push({ key: b.key, url: b.url, status: "missing-page", baseline: b.file });
  return out;
}

const pct = (r: number | undefined) => `${((r ?? 0) * 100).toFixed(1)}%`;

export function visualFindings(pages: VisualPage[]): FindingInput[] {
  const out: FindingInput[] = [];
  for (const p of pages) {
    if (p.status !== "changed" && p.status !== "size-changed") continue;
    const changed = p.status === "changed";
    out.push({
      ruleId: changed ? "visual:changed" : "visual:size-changed",
      severity: changed ? "moderate" : "minor",
      title: changed ? "Page looks different from the baseline" : "Page size changed since the baseline",
      description: changed
        ? `${p.key}: ${pct(p.diffRatio)} of the page differs from the baseline screenshot.`
        : `${p.key}: the full-page screenshot has a different size than the baseline (${pct(p.diffRatio)} differs), so content was added, removed or moved.`,
      recommendation: "Compare the baseline, current and diff images; if the change is intended, the next run uses this one as its baseline. Mask areas that change on every load (dates, carousels) with the maskSelectors option.",
      url: p.url,
      ...(p.pageId ? { pageId: p.pageId } : {}),
      occurrences: 1,
      evidence: { value: pct(p.diffRatio), ...(p.diff ? { screenshot: p.diff } : {}) },
    });
  }
  return out;
}

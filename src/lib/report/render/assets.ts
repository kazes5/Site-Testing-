// Turns run-relative image files into downscaled data URIs for the self-contained HTML
// (and therefore the PDF). No image library: Chromium decodes the file, draws it scaled on
// a canvas and re-encodes it. Full-page screenshots are cropped to their top part.
import fs from "fs";
import path from "path";
import type { Page } from "playwright";
import { resolveInside } from "../../runs/paths";
import { withOfflinePage } from "./browser";

/** 1×1 transparent GIF, used for missing or refused files so no <img> ever points anywhere. */
export const BLANK_IMAGE = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;

export interface ImageLimits {
  maxWidth: number;
  maxHeight: number; // taller images are cropped (after scaling) to their top part
  type: "image/jpeg" | "image/png";
  quality: number; // JPEG only
}

/** Screenshots: JPEG, at most 900 px wide, cropped to the first ~2 viewports. */
export const SCREENSHOT_LIMITS: ImageLimits = { maxWidth: 900, maxHeight: 1400, type: "image/jpeg", quality: 0.72 };
/** Diagrams the report renders itself (report/*.png, e.g. the site map): PNG keeps lines crisp. */
export const DIAGRAM_LIMITS: ImageLimits = { maxWidth: 1600, maxHeight: 4000, type: "image/png", quality: 1 };

export function limitsFor(rel: string): ImageLimits {
  return rel.replace(/\\/g, "/").startsWith("report/") ? DIAGRAM_LIMITS : SCREENSHOT_LIMITS;
}

/** The file behind a run-relative path, only if it stays inside the run folder and is an image. */
export function resolveImage(runDir: string, rel: string): { file: string; mime: string } | null {
  if (!rel || /^[a-z][a-z0-9+.-]*:/i.test(rel) || rel.startsWith("//")) return null; // URLs and data: are never fetched
  const file = resolveInside(runDir, rel);
  if (!file) return null;
  const mime = MIME[path.extname(file).toLowerCase()];
  if (!mime) return null;
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size === 0 || st.size > MAX_SOURCE_BYTES) return null;
    // Symlinks must not lead outside the run folder either.
    const realRoot = fs.realpathSync(runDir);
    if (!resolveInside(realRoot, path.relative(realRoot, fs.realpathSync(file)))) return null;
  } catch {
    return null;
  }
  return { file, mime };
}

async function downscale(page: Page, b64: string, mime: string, limits: ImageLimits): Promise<string | null> {
  return page.evaluate(
    async ({ b64, mime, limits }) => {
      const img = new Image();
      img.src = `data:${mime};base64,${b64}`;
      try {
        await img.decode();
      } catch {
        return null;
      }
      if (!img.naturalWidth || !img.naturalHeight) return null;
      const scale = Math.min(1, limits.maxWidth / img.naturalWidth);
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const fullH = Math.max(1, Math.round(img.naturalHeight * scale));
      const h = Math.min(fullH, limits.maxHeight);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.fillStyle = "#ffffff"; // JPEG has no alpha
      ctx.fillRect(0, 0, w, h);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, w, fullH);
      return canvas.toDataURL(limits.type, limits.quality);
    },
    { b64, mime, limits }
  );
}

/**
 * Data URIs for run-relative image paths (deduplicated). Missing, unsafe or undecodable
 * files map to BLANK_IMAGE. When Chromium is not available the original bytes are embedded.
 */
export async function embedImages(runDir: string, rels: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const todo: { rel: string; b64: string; mime: string; original: string }[] = [];
  for (const rel of Array.from(new Set(rels))) {
    const img = resolveImage(runDir, rel);
    if (!img) {
      out.set(rel, BLANK_IMAGE);
      continue;
    }
    const b64 = fs.readFileSync(img.file).toString("base64");
    todo.push({ rel, b64, mime: img.mime, original: `data:${img.mime};base64,${b64}` });
  }
  if (!todo.length) return out;

  try {
    await withOfflinePage(async (page) => {
      await page.setContent("<!doctype html><title>images</title>");
      for (const t of todo) {
        const scaled = await downscale(page, t.b64, t.mime, limitsFor(t.rel));
        // Keep whichever is smaller; an undecodable file is not embedded at all.
        out.set(t.rel, scaled === null ? BLANK_IMAGE : scaled.length < t.original.length ? scaled : t.original);
      }
    });
  } catch {
    for (const t of todo) if (!out.has(t.rel)) out.set(t.rel, t.original);
  }
  return out;
}

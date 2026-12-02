// OWNER: dev B (Phase 3). Per-report branding (client edition cover): validation and storage
// in <runDir>/report/branding.json. Used by /api/runs/<id>/report/branding.
import fs from "fs";
import path from "path";
import { z } from "zod";
import type { ReportBranding } from "../types";

export const BRANDING_TEXT_MAX = 200;
export const BRANDING_INTRO_MAX = 1000;
export const LOGO_MAX_BYTES = 200 * 1024;

const LOGO_RE = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_MAGIC = [0xff, 0xd8, 0xff];

const text = (max: number) =>
  z
    .string()
    .max(max, { message: `must be at most ${max} characters` })
    .nullable()
    .optional()
    .transform((v) => (typeof v === "string" && v.trim() ? v.trim() : undefined));

export const brandingSchema = z
  .object({
    clientName: text(BRANDING_TEXT_MAX),
    preparedBy: text(BRANDING_TEXT_MAX),
    intro: text(BRANDING_INTRO_MAX),
    logoDataUrl: z
      .string()
      .nullable()
      .optional()
      .transform((v, ctx) => {
        if (!v) return undefined;
        const m = LOGO_RE.exec(v);
        if (!m) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "must be a PNG or JPEG data URL (data:image/png;base64,… or data:image/jpeg;base64,…); SVG is not allowed" });
          return z.NEVER;
        }
        const bytes = Buffer.from(m[2], "base64");
        if (bytes.length > LOGO_MAX_BYTES) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: `must be at most ${LOGO_MAX_BYTES / 1024} kB (got ${Math.ceil(bytes.length / 1024)} kB)` });
          return z.NEVER;
        }
        const magic = m[1] === "png" ? PNG_MAGIC : JPEG_MAGIC;
        if (bytes.length < magic.length || magic.some((b, i) => bytes[i] !== b)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: `is not a valid ${m[1].toUpperCase()} image` });
          return z.NEVER;
        }
        return v;
      }),
  })
  .strict();

/** Validates a branding body; empty strings and nulls clear a field. */
export function parseBranding(body: unknown): { ok: true; branding: ReportBranding } | { ok: false; errors: string[] } {
  const r = brandingSchema.safeParse(body);
  if (!r.success) {
    return { ok: false, errors: r.error.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)) };
  }
  const branding: ReportBranding = {};
  for (const [k, v] of Object.entries(r.data)) if (v !== undefined) branding[k as keyof ReportBranding] = v;
  return { ok: true, branding };
}

export function brandingFile(runDir: string): string {
  return path.join(runDir, "report", "branding.json");
}

export function readBranding(runDir: string): ReportBranding | null {
  try {
    const raw = JSON.parse(fs.readFileSync(brandingFile(runDir), "utf-8"));
    const r = parseBranding(raw);
    return r.ok && Object.keys(r.branding).length ? r.branding : null;
  } catch {
    return null;
  }
}

/** Saves branding (an empty object removes the file). */
export function writeBranding(runDir: string, branding: ReportBranding): void {
  const file = brandingFile(runDir);
  if (!Object.keys(branding).length) {
    fs.rmSync(file, { force: true });
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(branding, null, 2));
  fs.renameSync(tmp, file);
}

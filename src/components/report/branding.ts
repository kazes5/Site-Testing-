// Client-side checks for the branding form. They mirror the server's zod rules for
// PUT /api/runs/<id>/report/branding (text at most 200 characters, intro 1,000; logo a PNG or
// JPEG of at most 200 kB, never SVG) so mistakes show up before saving. The server stays the
// authority: its 400 errors are shown next to the same fields.
import type { ReportBranding } from "@/lib/report/types";

export type BrandingField = "clientName" | "preparedBy" | "intro" | "logoDataUrl";
export type BrandingErrors = Partial<Record<BrandingField, string>>;

export const TEXT_LIMITS: Record<Exclude<BrandingField, "logoDataUrl">, number> = { clientName: 200, preparedBy: 200, intro: 1000 };
export const LOGO_MAX_BYTES = 200 * 1024;
export const LOGO_TYPES = ["image/png", "image/jpeg"] as const;
export type LogoType = (typeof LOGO_TYPES)[number];

export const FIELD_LABEL: Record<BrandingField, string> = {
  clientName: "Client name",
  preparedBy: "Prepared by",
  intro: "Introduction",
  logoDataUrl: "Logo",
};

export interface BrandingDraft {
  clientName: string;
  preparedBy: string;
  intro: string;
  logoDataUrl: string | null;
}

export const EMPTY_DRAFT: BrandingDraft = { clientName: "", preparedBy: "", intro: "", logoDataUrl: null };

export function draftFrom(b: ReportBranding | null | undefined): BrandingDraft {
  return { clientName: b?.clientName ?? "", preparedBy: b?.preparedBy ?? "", intro: b?.intro ?? "", logoDataUrl: b?.logoDataUrl ?? null };
}

/** The PUT body: trimmed, empty fields left out. */
export function brandingFrom(d: BrandingDraft): ReportBranding {
  const out: ReportBranding = {};
  const clientName = d.clientName.trim();
  const preparedBy = d.preparedBy.trim();
  const intro = d.intro.trim();
  if (clientName) out.clientName = clientName;
  if (preparedBy) out.preparedBy = preparedBy;
  if (intro) out.intro = intro;
  if (d.logoDataUrl) out.logoDataUrl = d.logoDataUrl;
  return out;
}

export function validateText(d: BrandingDraft): BrandingErrors {
  const errors: BrandingErrors = {};
  for (const [field, max] of Object.entries(TEXT_LIMITS) as [keyof typeof TEXT_LIMITS, number][]) {
    const len = d[field].trim().length;
    if (len > max) errors[field] = `${FIELD_LABEL[field]} is ${len.toLocaleString("en")} characters; the limit is ${max.toLocaleString("en")}.`;
  }
  return errors;
}

/** The real image type from the file's first bytes (a renamed SVG or GIF is caught here). */
export function sniffImageType(head: Uint8Array): LogoType | null {
  if (head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47 && head[4] === 0x0d && head[5] === 0x0a && head[6] === 0x1a && head[7] === 0x0a) return "image/png";
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  return null;
}

export function formatKb(bytes: number): string {
  return `${Math.ceil(bytes / 1024).toLocaleString("en")} kB`;
}

/** Why a chosen logo file can't be used, or null when it is fine. */
export function logoProblem(file: { name: string; size: number; type: string }, head: Uint8Array): string | null {
  const sniffed = sniffImageType(head);
  if (file.type === "image/svg+xml" || /\.svgz?$/i.test(file.name)) return "SVG logos aren't accepted (they can carry scripts). Use a PNG or JPEG.";
  if (!sniffed) return `“${file.name}” isn't a PNG or JPEG image. Use a PNG or JPEG.`;
  if (file.size > LOGO_MAX_BYTES) return `“${file.name}” is ${formatKb(file.size)}; the limit is ${formatKb(LOGO_MAX_BYTES)}. Use a smaller image.`;
  return null;
}

/** Reads a file as a data URL with the sniffed (not the claimed) media type. */
export async function readLogo(file: File): Promise<{ dataUrl: string } | { error: string }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const problem = logoProblem(file, bytes.subarray(0, 16));
  if (problem) return { error: problem };
  const type = sniffImageType(bytes)!;
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...Array.from(bytes.subarray(i, i + 0x8000)));
  return { dataUrl: `data:${type};base64,${btoa(binary)}` };
}

/**
 * Maps the server's 400 body ({ error, errors[] }, as the settings API answers) to fields.
 * Messages that name no field ("clientName: …", "logoDataUrl …") are returned as general.
 */
export function serverErrors(body: unknown): { fields: BrandingErrors; general: string[] } {
  const b = (body ?? {}) as { error?: unknown; errors?: unknown };
  const list = Array.isArray(b.errors) ? b.errors.map(String) : typeof b.error === "string" ? [b.error] : [];
  const fields: BrandingErrors = {};
  const general: string[] = [];
  for (const msg of list) {
    const field = (Object.keys(FIELD_LABEL) as BrandingField[]).find((f) => msg.startsWith(f) || msg.toLowerCase().startsWith(FIELD_LABEL[f].toLowerCase()));
    if (field && !fields[field]) fields[field] = msg.replace(new RegExp(`^${field}\\s*[:.-]?\\s*`), "") || msg;
    else general.push(msg);
  }
  if (!list.length) general.push("The server rejected the branding.");
  return { fields, general };
}

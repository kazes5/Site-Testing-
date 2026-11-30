import fs from "fs";
import path from "path";
import { z } from "zod";
import { dataDir } from "../runs/paths";
import type { HostLabel } from "../runs/types";

const SettingsSchema = z.object({
  // Hosts not listed here are treated as production (there is no staging environment).
  hostLabels: z.record(z.enum(["production", "staging", "demo"])).default({}),
  // Extra dangerous-action terms (plain, case-insensitive substrings) on top of the defaults.
  denylistExtra: z.array(z.string().min(1)).default([]),
  // Terms that override the denylist (e.g. "remove filter").
  allowlistExtra: z.array(z.string().min(1)).default([]),
});

export type AppSettings = z.infer<typeof SettingsSchema>;

function settingsPath(): string {
  return path.join(dataDir(), "settings.json");
}

export function loadSettings(): AppSettings {
  const file = settingsPath();
  if (!fs.existsSync(file)) return SettingsSchema.parse({});
  return SettingsSchema.parse(JSON.parse(fs.readFileSync(file, "utf-8")));
}

export function saveSettings(settings: AppSettings): AppSettings {
  const parsed = SettingsSchema.parse(settings);
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(parsed, null, 2));
  return parsed;
}

export function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, "");
}

/** Exact host first, then the same host with/without a leading "www.". Default: production. */
export function hostLabelFor(host: string, settings: AppSettings): HostLabel {
  const h = normalizeHost(host);
  const labels = Object.fromEntries(Object.entries(settings.hostLabels).map(([k, v]) => [normalizeHost(k), v]));
  if (labels[h]) return labels[h];
  const alt = h.startsWith("www.") ? h.slice(4) : `www.${h}`;
  return labels[alt] ?? "production";
}

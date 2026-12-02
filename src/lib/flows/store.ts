// Saved flows (paths picked on the map, replayed by flow-tests): data/flows/<host>.json.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { z } from "zod";
import type { SavedFlow } from "../actions/results";
import { dataDir } from "../runs/paths";
import { REDACTED } from "../safety/redact";
import type { Step } from "../steps/types";

const HOST_RE = /^[a-z0-9.-]{1,253}(:\d{1,5})?$/;

export function isValidHost(host: unknown): host is string {
  return typeof host === "string" && HOST_RE.test(host);
}

function flowsFile(host: string): string {
  return path.join(dataDir(), "flows", `${host.replace(/:/g, "_")}.json`);
}

const loc = z.string().min(1).max(500);
const StepSchema: z.ZodType<Step> = z.union([
  z.object({ op: z.literal("goto"), url: z.string().url() }),
  z.object({ op: z.enum(["click", "check", "submit", "expectVisible", "expectHidden", "expectInvalid"]), locator: loc }),
  z.object({ op: z.enum(["fill", "select"]), locator: loc, value: z.string().max(10_000) }),
  z.object({ op: z.literal("press"), locator: loc, key: z.string().min(1).max(40) }),
  z.object({ op: z.enum(["back", "reload", "clearCookies", "waitForLoad", "expectNoConsoleErrors", "expectNoFailedRequests", "expectNoNavigation"]) }),
  z.object({ op: z.literal("expectUrl"), template: z.string().min(1).max(500) }),
  z.object({ op: z.literal("expectStatus"), max: z.number().int().min(100).max(599) }),
  z.object({ op: z.literal("expectText"), locator: loc, text: z.string().max(1000) }),
  z.object({ op: z.literal("expectNoRequest"), method: z.string().min(1).max(10), urlPattern: z.string().max(500) }),
  z.object({ op: z.literal("screenshot"), name: z.string().min(1).max(80) }),
]) as z.ZodType<Step>;

export const SaveFlowSchema = z.object({
  name: z.string().trim().min(1).max(120),
  host: z.string().refine(isValidHost, "must be a hostname (optionally with :port)"),
  startUrl: z.string().url(),
  steps: z.array(StepSchema).min(1).max(100),
});

/** Password-looking fill values are never stored (the locator says "password", "pwd"…). */
function scrubSteps(steps: Step[]): Step[] {
  return steps.map((s) => (s.op === "fill" && /password|passwd|pwd|secret|token/i.test(s.locator) && s.value ? { ...s, value: REDACTED } : s));
}

export function listFlows(host: string): SavedFlow[] {
  if (!isValidHost(host)) return [];
  const file = flowsFile(host);
  if (!fs.existsSync(file)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf-8")) as { flows?: SavedFlow[] };
    return Array.isArray(data.flows) ? data.flows : [];
  } catch {
    return [];
  }
}

function writeFlows(host: string, flows: SavedFlow[]): void {
  const file = flowsFile(host);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ flows }, null, 2));
}

/** Validates (throws ZodError) and appends a saved flow. */
export function saveFlow(input: unknown): SavedFlow {
  const parsed = SaveFlowSchema.parse(input);
  const flow: SavedFlow = {
    id: `flow-${crypto.randomBytes(5).toString("hex")}`,
    name: parsed.name,
    host: parsed.host,
    startUrl: parsed.startUrl,
    steps: scrubSteps(parsed.steps),
    createdAt: new Date().toISOString(),
    source: "saved",
  };
  writeFlows(parsed.host, [...listFlows(parsed.host), flow]);
  return flow;
}

/** Deletes a flow by id from whichever host file holds it. */
export function deleteFlow(id: string): boolean {
  if (!/^flow-[a-z0-9]{1,40}$/.test(id)) return false;
  const dir = path.join(dataDir(), "flows");
  if (!fs.existsSync(dir)) return false;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    const host = f.slice(0, -5).replace(/_(\d+)$/, ":$1");
    const flows = listFlows(host);
    const kept = flows.filter((x) => x.id !== id);
    if (kept.length !== flows.length) {
      writeFlows(host, kept);
      return true;
    }
  }
  return false;
}

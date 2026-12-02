// A minimal ActionContext for running one Phase 4 action directly against the fixture site
// (no RunManager), with hand-made artifacts of the actions it depends on.
import fs from "fs";
import path from "path";
import { chromium } from "playwright";
import type { ActionContext, FindingInput } from "@/lib/actions/types";
import { DangerousActionGuard } from "@/lib/safety/guard";
import type { RunEventPayload } from "@/lib/runs/types";
import { DEFAULT_RUN_SETTINGS } from "@/lib/runs/types";

export function stubCtx(opts: {
  actionId: string;
  url: string;
  artifacts?: Record<string, unknown>;
  mode?: "read-only" | "full";
  authProfile?: string;
}) {
  const runDir = fs.mkdtempSync(path.join(process.env.SE_DATA_DIR ?? "/tmp", "run-stub-"));
  const events: RunEventPayload[] = [];
  const findings: FindingInput[] = [];
  const ctx: ActionContext = {
    runId: "run-stub",
    runDir,
    actionDir: path.join(runDir, "actions", opts.actionId),
    actionId: opts.actionId,
    url: opts.url,
    settings: { ...DEFAULT_RUN_SETTINGS, ...(opts.authProfile ? { authProfile: opts.authProfile } : {}) },
    safety: {
      host: new URL(opts.url).host,
      hostLabel: opts.mode === "full" ? "demo" : "production",
      interactiveMode: opts.mode ?? "read-only",
      intrusiveAllowed: false,
      optIns: { formSubmissions: false, intrusive: false },
      confirmedHost: null,
      attestedAt: new Date().toISOString(),
    },
    signal: new AbortController().signal,
    guard: new DangerousActionGuard(),
    collectors: [],
    emit: (p) => events.push(p),
    event: (name, data) => events.push({ type: "action_event", actionId: opts.actionId, name, data }),
    progress: () => undefined,
    log: (level, message) => events.push({ type: "log", level, actionId: opts.actionId, message }),
    finding: (f) => findings.push(f),
    artifact: <T,>(id: string) => opts.artifacts?.[id] as T | undefined,
    waitForInput: () => Promise.reject(new Error("no gate")),
    launchBrowser: () => chromium.launch({ headless: true }),
  };
  return { ctx, events, findings, runDir };
}

// Minimal ActionContext stub for driving a page collector directly in unit tests.
import type { ActionContext, FindingInput } from "@/lib/actions/types";
import { DEFAULT_RUN_SETTINGS } from "@/lib/runs/types";

export function fakeCollectorCtx(over: Partial<ActionContext> = {}): ActionContext & { findings: FindingInput[]; logs: string[] } {
  const findings: FindingInput[] = [];
  const logs: string[] = [];
  const ctx = {
    runId: "run-test-1",
    runDir: "/tmp/se-unused",
    actionDir: "/tmp/se-unused/actions/x",
    actionId: "x",
    url: "http://127.0.0.1/",
    settings: DEFAULT_RUN_SETTINGS,
    safety: { host: "127.0.0.1", hostLabel: "demo", interactiveMode: "full", intrusiveAllowed: false, optIns: { formSubmissions: false, intrusive: false }, confirmedHost: null, attestedAt: "" },
    signal: new AbortController().signal,
    guard: { check: () => ({ dangerous: false }) } as any,
    collectors: [],
    emit: () => undefined,
    event: () => undefined,
    progress: () => undefined,
    log: (_l: string, m: string) => void logs.push(m),
    finding: (f: FindingInput) => void findings.push(f),
    artifact: () => undefined,
    waitForInput: async () => undefined as any,
    launchBrowser: async () => {
      throw new Error("not in unit tests");
    },
    findings,
    logs,
    ...over,
  };
  return ctx as any;
}

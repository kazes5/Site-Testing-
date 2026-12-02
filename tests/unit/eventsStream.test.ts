import fs from "fs";
import path from "path";
import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { useTempDataDir } from "./helpers";

// The SSE route keeps the stream open after a run ends until report_ready arrives (bounded),
// and never cuts a replay at an intermediate terminal status (resumed runs).
let GET: typeof import("@/app/api/runs/[runId]/events/route").GET;
let getRunManager: typeof import("@/lib/runs").getRunManager;

beforeAll(async () => {
  useTempDataDir();
  ({ GET } = await import("@/app/api/runs/[runId]/events/route"));
  ({ getRunManager } = await import("@/lib/runs"));
});

function writeRun(runId: string, finishedAt: string, events: object[]) {
  const dir = path.join(process.env.SE_DATA_DIR!, "runs", runId);
  fs.mkdirSync(dir, { recursive: true });
  const state = {
    version: 2,
    runId,
    url: "https://x.example/",
    createdAt: finishedAt,
    finishedAt,
    status: "completed",
    settings: { headless: true, maxPages: 1, maxDepth: 0, delayMs: 0, respectRobots: true },
    safety: { host: "x.example", hostLabel: "production", interactiveMode: "read-only", intrusiveAllowed: false, optIns: { formSubmissions: false, intrusive: false }, confirmedHost: null, attestedAt: finishedAt },
    actions: [],
  };
  fs.writeFileSync(path.join(dir, "run.json"), JSON.stringify(state));
  fs.writeFileSync(path.join(dir, "events.ndjson"), events.map((e, i) => JSON.stringify({ ...e, seq: i + 1, ts: finishedAt })).join("\n") + "\n");
}

async function readAll(runId: string, timeoutMs = 5000): Promise<{ types: string[]; ended: boolean; ms: number }> {
  const t0 = Date.now();
  const res = await GET(new NextRequest(`http://localhost/api/runs/${runId}/events?since=0`), { params: { runId } });
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let text = "";
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const r = await Promise.race([reader.read(), new Promise<{ done: true; value: undefined; timeout: true }>((ok) => setTimeout(() => ok({ done: true, value: undefined, timeout: true }), deadline - Date.now()))]);
    if ((r as { timeout?: boolean }).timeout) break;
    if (r.done) break;
    text += dec.decode(r.value);
  }
  await reader.cancel().catch(() => {});
  const types = text
    .split("\n\n")
    .map((c) => c.split("\n").find((l) => l.startsWith("data: ")))
    .filter(Boolean)
    .map((l) => JSON.parse(l!.slice(6)).type ?? "end");
  return { types, ended: text.includes("event: end"), ms: Date.now() - t0 };
}

const now = () => new Date().toISOString();

describe("run events stream", () => {
  it("replays a resumed run past its first terminal status and ends after report_ready", async () => {
    writeRun("run-resumed-1", now(), [
      { type: "run_status", status: "running" },
      { type: "run_status", status: "interrupted" },
      { type: "run_status", status: "queued" },
      { type: "run_status", status: "running" },
      { type: "run_status", status: "completed" },
      { type: "report_ready", generatedAt: now() },
    ]);
    const r = await readAll("run-resumed-1");
    expect(r.types.filter((t) => t !== "end")).toEqual(["run_status", "run_status", "run_status", "run_status", "run_status", "report_ready"]);
    expect(r.ended).toBe(true);
    expect(r.ms).toBeLessThan(2000);
  });

  it("ends right away for runs that finished long ago without a report", async () => {
    writeRun("run-old-1", new Date(Date.now() - 60 * 60_000).toISOString(), [{ type: "run_status", status: "completed" }]);
    const r = await readAll("run-old-1");
    expect(r.ended).toBe(true);
    expect(r.ms).toBeLessThan(2000);
  });

  it("keeps a just-finished run's stream open until report_ready arrives", async () => {
    writeRun("run-fresh-1", now(), [{ type: "run_status", status: "completed" }]);
    setTimeout(() => getRunManager().eventLog("run-fresh-1").append({ type: "report_ready", generatedAt: now() }), 400);
    const r = await readAll("run-fresh-1");
    expect(r.types).toContain("report_ready");
    expect(r.ended).toBe(true);
    expect(r.ms).toBeGreaterThanOrEqual(350);
    expect(r.ms).toBeLessThan(3000);
  });
});

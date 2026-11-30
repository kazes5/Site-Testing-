import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { EventLog } from "@/lib/runs/eventLog";
import { useTempDataDir } from "./helpers";

describe("event log", () => {
  it("persists before broadcasting and replays from a sequence number", () => {
    const file = path.join(useTempDataDir(), "events.ndjson");
    const log = new EventLog(file);
    const seen: number[] = [];
    const unsubscribe = log.subscribe((e) => seen.push(e.seq));
    log.append({ type: "run_status", status: "queued" });
    log.append({ type: "log", level: "info", message: "hello" });
    unsubscribe();
    log.append({ type: "run_status", status: "running" });

    expect(seen).toEqual([1, 2]);
    expect(log.readSince(0).map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(log.readSince(2).map((e) => e.type)).toEqual(["run_status"]);
  });

  it("continues numbering after a restart and tolerates a torn last line", () => {
    const file = path.join(useTempDataDir(), "events.ndjson");
    new EventLog(file).append({ type: "run_status", status: "queued" });
    fs.appendFileSync(file, '{"type":"log","seq":');
    const reopened = new EventLog(file);
    expect(reopened.append({ type: "run_status", status: "running" }).seq).toBe(2);
    expect(reopened.readSince(0)).toHaveLength(2);
  });

  it("isolates a throwing subscriber and redacts secrets", () => {
    const file = path.join(useTempDataDir(), "events.ndjson");
    const log = new EventLog(file);
    log.subscribe(() => {
      throw new Error("closed stream");
    });
    const e = log.append({ type: "action_event", actionId: "flows", name: "request", data: { headers: { cookie: "sid=secret" } } });
    expect(JSON.stringify(e)).not.toContain("sid=secret");
    expect(fs.readFileSync(file, "utf-8")).not.toContain("sid=secret");
  });
});

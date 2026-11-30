import fs from "fs";
import path from "path";
import type { RunEvent, RunEventPayload } from "./types";
import { redactDeep } from "../safety/redact";

type Listener = (event: RunEvent) => void;

function parseLines(text: string): RunEvent[] {
  const out: RunEvent[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // A torn final line (process killed mid-write) is skipped rather than failing the replay.
    }
  }
  return out;
}

/**
 * Append-only, replayable event log for one run (events.ndjson). Every event is written to
 * disk *before* it is broadcast, so a client that reconnects with ?since=<seq> can always
 * catch up exactly — nothing is only ever in memory.
 */
export class EventLog {
  private seq = 0;
  private listeners = new Set<Listener>();

  constructor(private readonly file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file)) {
      const text = fs.readFileSync(file, "utf-8");
      this.seq = parseLines(text).reduce((max, e) => Math.max(max, e.seq ?? 0), 0);
      // Terminate a torn final line (process killed mid-write); otherwise the next event
      // would be glued onto it and lost on replay.
      if (text.length > 0 && !text.endsWith("\n")) fs.appendFileSync(file, "\n");
    }
  }

  get lastSeq(): number {
    return this.seq;
  }

  append(payload: RunEventPayload): RunEvent {
    // Defence in depth: actions are expected to redact what they emit, but secrets that slip
    // through (cookie headers, password fields) are scrubbed again before touching disk.
    const event = { ...(redactDeep(payload) as RunEventPayload), seq: ++this.seq, ts: new Date().toISOString() } as RunEvent;
    fs.appendFileSync(this.file, JSON.stringify(event) + "\n");
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // A broken subscriber (e.g. a closed SSE stream) must never break the run.
      }
    }
    return event;
  }

  readSince(since = 0): RunEvent[] {
    return EventLog.readFile(this.file, since);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  static readFile(file: string, since = 0): RunEvent[] {
    if (!fs.existsSync(file)) return [];
    return parseLines(fs.readFileSync(file, "utf-8")).filter((e) => e.seq > since);
  }
}

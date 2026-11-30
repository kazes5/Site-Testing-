import fs from "fs";
import path from "path";
import type { RunState } from "./types";
import { isValidRunId, runDir, runsDir } from "./paths";

export function runStatePath(runId: string): string {
  return path.join(runDir(runId), "run.json");
}

export function eventsPath(runId: string): string {
  return path.join(runDir(runId), "events.ndjson");
}

// Write-then-rename so a crash mid-write can never leave a truncated run.json behind.
export function writeRunState(state: RunState): void {
  const file = runStatePath(state.runId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, file);
}

export function readRunState(runId: string): RunState | null {
  if (!isValidRunId(runId)) return null;
  const file = runStatePath(runId);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    return null;
  }
}

/** v2 runs only (folders with a run.json), newest first. v1 run folders are ignored. */
export function listRunStates(): RunState[] {
  const root = runsDir();
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root)
    .filter(isValidRunId)
    .map(readRunState)
    .filter((s): s is RunState => s !== null && s.version === 2)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

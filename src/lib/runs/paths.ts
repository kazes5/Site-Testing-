import crypto from "crypto";
import path from "path";

// Root for all persisted state. Overridable so tests (and, later, the CLI) can point a
// RunManager at an isolated folder instead of the project's data/.
export function dataDir(): string {
  return process.env.SE_DATA_DIR ? path.resolve(process.env.SE_DATA_DIR) : path.join(process.cwd(), "data");
}

export function runsDir(): string {
  return path.join(dataDir(), "runs");
}

// v1 ids are "run-<timestamp>", v2 adds a random suffix so two runs started in the same
// millisecond can't collide. Anything else is rejected before it is ever joined into a path.
const RUN_ID_RE = /^run-[A-Za-z0-9-]{1,64}$/;

export function isValidRunId(id: unknown): id is string {
  return typeof id === "string" && RUN_ID_RE.test(id);
}

export function newRunId(): string {
  return `run-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
}

export function runDir(runId: string): string {
  if (!isValidRunId(runId)) throw new Error(`Invalid run id: ${runId}`);
  return path.join(runsDir(), runId);
}

/**
 * Resolves `rel` against `root` and returns the absolute path only if it stays strictly
 * inside `root`. Uses path.relative rather than a string-prefix check, so a sibling such as
 * "data/runs-x" can't pass for "data/runs" (the bug in v1's /api/screenshot).
 */
export function resolveInside(root: string, rel: string): string | null {
  const absRoot = path.resolve(root);
  const resolved = path.resolve(absRoot, rel);
  const r = path.relative(absRoot, resolved);
  if (r === "" || r.startsWith("..") || path.isAbsolute(r)) return null;
  return resolved;
}

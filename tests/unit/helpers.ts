import fs from "fs";
import os from "os";
import path from "path";

/** Points SE_DATA_DIR at a fresh temp folder so each test has isolated run storage. */
export function useTempDataDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "se-test-"));
  process.env.SE_DATA_DIR = dir;
  return dir;
}

export async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

import archiver from "archiver";
import fs from "fs";
import path from "path";

const EXCLUDE = new Set(["suite.zip", "test-results", "node_modules"]);

/** Zips `dir` into `zipPath` (which may live inside `dir`) with every entry under `prefix/`. */
export function zipDirectory(dir: string, zipPath: string, prefix: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tmp = `${zipPath}.partial`;
    const output = fs.createWriteStream(tmp);
    const archive = archiver("zip", { zlib: { level: 9 } });
    output.on("close", () => {
      try {
        fs.renameSync(tmp, zipPath);
        resolve();
      } catch (err) {
        reject(err);
      }
    });
    output.on("error", reject);
    archive.on("error", reject);
    archive.on("warning", (err) => {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") reject(err);
    });
    archive.pipe(output);
    for (const entry of fs.readdirSync(dir)) {
      if (EXCLUDE.has(entry) || entry.endsWith(".partial")) continue;
      const abs = path.join(dir, entry);
      const name = `${prefix}/${entry}`;
      if (fs.statSync(abs).isDirectory()) archive.directory(abs, name);
      else archive.file(abs, { name });
    }
    void archive.finalize();
  });
}

// CLI: map a site without the web UI, using the same run engine and actions.
//
//   npm run map -- https://example.com --i-have-permission [options]
//
// The run is stored in data/runs/<runId>/ like any other, so it also appears in the web UI.
import fs from "fs";
import path from "path";
import { buildReportAfterRun, createRegistry } from "../src/lib/runs";
import { RunManager, isRunRequestError } from "../src/lib/runs/runManager";
import { runDir } from "../src/lib/runs/paths";
import { readGraph } from "../src/lib/map/outputs";
import { toDot, toMermaid } from "../src/lib/map/graph";

const HELP = `Usage: npm run map -- <url> --i-have-permission [options]

Maps a site (robots.txt, sitemap.xml, rendered crawl) and extracts its forms, fields and buttons.

Options:
  --i-have-permission   Required. Confirms you own the site or have permission to test it.
  --max-pages <n>       Pages to map (default 20)
  --max-depth <n>       Link depth from the start URL (default 2)
  --max-per-template <n> Pages per URL template such as /product/:id (default 5)
  --delay <ms>          Pause between page loads (default 0)
  --include <a,b>       Only crawl paths containing one of these
  --exclude <a,b>       Skip paths containing one of these
  --no-extract          Pages only; skip the fields/buttons/forms inventory
  --no-sitemap          Don't read sitemap.xml
  --ignore-robots       Crawl URLs that robots.txt disallows
  --watch               Show the browser window
  --format <f>          Also write the map as json | mermaid | dot (with --out, or to stdout)
  --out <file>          File for --format
  --quiet               Only print the final summary
  -h, --help            Show this help
`;

function parseArgs(argv: string[]) {
  const flags = new Map<string, string | true>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h") flags.set("help", true);
    else if (a.startsWith("--")) {
      const key = a.slice(2);
      const takesValue = ["max-pages", "max-depth", "max-per-template", "delay", "include", "exclude", "format", "out"].includes(key);
      if (takesValue) {
        const v = argv[++i];
        if (v === undefined) throw new Error(`--${key} needs a value`);
        flags.set(key, v);
      } else flags.set(key, true);
    } else positional.push(a);
  }
  return { flags, positional };
}

function num(flags: Map<string, string | true>, key: string, fallback: number): number {
  const v = flags.get(key);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`--${key} must be a whole number`);
  return n;
}

async function main(): Promise<number> {
  const { flags, positional } = parseArgs(process.argv.slice(2));
  if (flags.has("help") || positional.length === 0) {
    process.stdout.write(HELP);
    return positional.length === 0 && !flags.has("help") ? 1 : 0;
  }
  const url = positional[0];
  const list = (key: string) => (typeof flags.get(key) === "string" ? String(flags.get(key)).split(",").map((s) => s.trim()).filter(Boolean) : undefined);
  const format = flags.get("format");
  if (format !== undefined && !["json", "mermaid", "dot"].includes(String(format))) throw new Error("--format must be json, mermaid or dot");
  const quiet = flags.has("quiet");

  const manager: RunManager = new RunManager({
    registry: createRegistry(),
    recoverInterrupted: false,
    onRunFinished: (state) => buildReportAfterRun(state, manager),
  });
  let state;
  try {
    state = manager.createRun({
      url,
      actions: [
        { id: "discover", options: { useSitemap: !flags.has("no-sitemap"), maxPerTemplate: num(flags, "max-per-template", 5) } },
        ...(flags.has("no-extract") ? [] : [{ id: "extract" }]),
      ],
      settings: {
        maxPages: num(flags, "max-pages", 20),
        maxDepth: num(flags, "max-depth", 2),
        delayMs: num(flags, "delay", 0),
        includePatterns: list("include"),
        excludePatterns: list("exclude"),
        respectRobots: !flags.has("ignore-robots"),
        headless: !flags.has("watch"),
      },
      attestation: flags.has("i-have-permission"),
    });
  } catch (err) {
    if (isRunRequestError(err)) {
      for (const e of err.errors) process.stderr.write(`error: ${e}${e.includes("permission") ? " (pass --i-have-permission)" : ""}\n`);
      return 2;
    }
    throw err;
  }

  const runId = state.runId;
  process.on("SIGINT", () => {
    process.stderr.write("\nCancelling…\n");
    manager.cancel(runId);
  });

  if (!quiet) process.stderr.write(`Run ${runId} → ${url}\n`);
  manager.eventLog(runId).subscribe((e) => {
    if (quiet) return;
    if (e.type === "action_event" && e.name === "page_captured") {
      const p = e.data as { url: string; status: number; foundVia?: string[] };
      process.stderr.write(`  ${String(p.status).padStart(3)}  ${p.url}  (${(p.foundVia ?? []).join(", ")})\n`);
    } else if (e.type === "log" && e.level !== "info") process.stderr.write(`  ${e.level}: ${e.message}\n`);
    else if (e.type === "action_status" && e.status !== "running") process.stderr.write(`• ${e.actionId}: ${e.status}${e.error ? ` — ${e.error}` : ""}\n`);
  });
  await manager.idle();

  const final = manager.getRun(runId)!;
  const dir = runDir(runId);
  const graph = readGraph(dir);
  process.stderr.write(`\nStatus: ${final.status}\n`);
  for (const a of final.actions) {
    const metrics = a.summary?.metrics.map((m) => `${m.label}: ${m.value}`).join(", ");
    process.stderr.write(`  ${a.label}: ${a.status}${metrics ? ` (${metrics})` : ""}${a.error ? ` — ${a.error}` : ""}${a.skipReason ? ` — ${a.skipReason}` : ""}\n`);
  }
  if (graph) {
    process.stderr.write(`\nMap files:\n  ${path.join(dir, "graph.json")}\n  ${path.join(dir, "map.mmd")}\n  ${path.join(dir, "map.dot")}\n`);
    if (format) {
      const body = format === "json" ? JSON.stringify(graph, null, 2) : format === "mermaid" ? toMermaid(graph) : toDot(graph);
      const out = flags.get("out");
      if (typeof out === "string") {
        fs.writeFileSync(out, body);
        process.stderr.write(`Wrote ${format} to ${out}\n`);
      } else process.stdout.write(body);
    }
  }
  return final.status === "completed" ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    process.stderr.write(`error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }
);

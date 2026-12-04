// Phase 6 smoke run (MVP): auth-checks, idor, injection and rate-limits on the fixture, with
// the intrusive opt-in and the hostname confirmed, and login sessions A (Alice) and B (Bob)
// imported. Three runs, because the fixture's sections are not linked to each other:
//   1. logged in as A on /qa/app/: auth-checks, idor (second session B), injection;
//   2. anonymous on /qa/sec/: injection (SQL error) and rate-limits (throttled login);
//   3. anonymous on /qa/app/login: rate-limits (unthrottled login).
// Safety is asserted strictly: no dangerous request, exactly N attempts per form, no POST
// probe in read-only mode, and no cookie value anywhere in the run folders.
import fs from "fs";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuthChecksData, IdorData, InjectionData, RateLimitsData } from "@/lib/actions/results";
import type { Finding } from "@/lib/actions/types";
import { importProfile } from "@/lib/auth/api";
import { generateReport } from "@/lib/report";
import { createRegistry } from "@/lib/runs";
import { RunManager, RunRequestError } from "@/lib/runs/runManager";
import { readRunState } from "@/lib/runs/runStore";
import type { RunState } from "@/lib/runs/types";
import { QA_SESSION_COOKIE, QA_SESSION_COOKIE_B, startFixtureSite, FixtureSite } from "../fixtures/site";
import { useTempDataDir } from "./helpers";

interface Result<T> {
  data: T;
  findings: Finding[];
}

function allFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? allFiles(p) : [p];
  });
}

describe("Phase 6 smoke: security actions on the fixture (intrusive opt-in confirmed)", () => {
  let site: FixtureSite;
  let host: string;
  let manager: RunManager;
  const runs: { state: RunState; dir: string }[] = [];
  const read = <T,>(run: number, id: string) => JSON.parse(fs.readFileSync(path.join(runs[run].dir, "actions", id, "result.json"), "utf-8")) as Result<T>;

  async function run(req: Parameters<RunManager["createRun"]>[0]) {
    const created = manager.createRun(req);
    await manager.idle();
    const dir = path.join(process.env.SE_DATA_DIR!, "runs", created.runId);
    await generateReport(dir); // the report must not contain secrets either
    runs.push({ state: readRunState(created.runId)!, dir });
  }

  beforeAll(async () => {
    site = await startFixtureSite();
    useTempDataDir();
    host = new URL(site.url).hostname;
    await importProfile({ name: "alice", cookies: [{ ...QA_SESSION_COOKIE, domain: host, path: "/" }] });
    await importProfile({ name: "bob", cookies: [{ ...QA_SESSION_COOKIE_B, domain: host, path: "/" }] });
    manager = new RunManager({ registry: createRegistry() });
    const confirmed = { attestation: true, optIns: { intrusive: true }, confirmHost: host };

    await run({
      url: `${site.url}qa/app/`,
      actions: [{ id: "discover", options: { useSitemap: false } }, { id: "extract" }, { id: "auth-checks" }, { id: "idor", options: { secondProfile: "bob" } }, { id: "injection" }],
      settings: { maxPages: 20, maxDepth: 2, authProfile: "alice" },
      ...confirmed,
    });
    await run({
      url: `${site.url}qa/sec/`,
      actions: [{ id: "discover", options: { useSitemap: false } }, { id: "extract" }, { id: "injection" }, { id: "rate-limits" }],
      settings: { maxPages: 10, maxDepth: 2 },
      ...confirmed,
    });
    await run({
      url: `${site.url}qa/app/login`,
      actions: [{ id: "discover", options: { useSitemap: false } }, { id: "extract" }, { id: "rate-limits" }],
      settings: { maxPages: 10, maxDepth: 1 },
      ...confirmed,
    });
  }, 300_000);
  afterAll(() => site?.close());

  it("every action succeeded, in read-only mode, with the intrusive opt-in recorded", () => {
    for (const r of runs) {
      expect(r.state.safety).toMatchObject({ interactiveMode: "read-only", intrusiveAllowed: true, confirmedHost: host, optIns: { intrusive: true } });
      expect(r.state.actions.filter((a) => a.status !== "succeeded").map((a) => [a.id, a.status, a.error])).toEqual([]);
    }
  });

  it("auth-checks: /qa/app/reports is exposed, /qa/app/api/me is protected", () => {
    const ac = read<AuthChecksData>(0, "auth-checks");
    const byPath = (p: string) => ac.data.results.find((r) => new URL(r.url).pathname === p);
    expect(byPath("/qa/app/reports")).toMatchObject({ verdict: "exposed", loggedOutStatus: 200 });
    expect(byPath("/qa/app/api/me")).toMatchObject({ kind: "api", verdict: "protected", loggedOutStatus: 401 });
    expect(byPath("/qa/app/dashboard")).toMatchObject({ verdict: "protected", loggedOutStatus: 302 });
    expect(byPath("/qa/app/search")?.verdict).toBe("public");
    expect(ac.data.exposed).toBe(1);
    expect(ac.findings.map((f) => [f.ruleId, new URL(f.url!).pathname])).toEqual([["auth-checks:exposed-when-logged-out", "/qa/app/reports"]]);
    expect(ac.data.requestsSent).toBeGreaterThan(ac.data.checked);
  });

  it("idor: orders leak to user B, invoices are isolated (GET only)", () => {
    const idor = read<IdorData>(0, "idor");
    const byPath = (p: string) => idor.data.results.find((r) => new URL(r.url).pathname === p);
    expect(byPath("/qa/app/orders/1001")).toMatchObject({ verdict: "leaked", ownerStatus: 200, otherStatus: 200, sameContent: true });
    expect(byPath("/qa/app/invoices/5001")).toMatchObject({ verdict: "isolated", ownerStatus: 200, otherStatus: 403 });
    expect(idor.data).toMatchObject({ profileA: "alice", profileB: "bob", leaked: 1 });
    expect(idor.findings.map((f) => [f.ruleId, f.severity, new URL(f.url!).pathname])).toEqual([["idor:cross-user-access", "critical", "/qa/app/orders/1001"]]);
    // A + B per URL, plus one logged-out request for the URL that looked leaked
    expect(idor.data.requestsSent).toBe(idor.data.checked * 2 + 1);
  });

  it("injection: echo is flagged, search is not; POST forms skipped in read-only mode", () => {
    const inj = read<InjectionData>(0, "injection");
    const flagged = inj.findings.filter((f) => f.ruleId === "injection:reflected-unescaped").map((f) => new URL(f.url!).pathname);
    expect(flagged).toEqual(["/qa/app/echo"]);
    const search = inj.data.results.filter((r) => r.action && new URL(r.action).pathname === "/qa/app/search" && r.payloadKind === "xss-marker");
    expect(search.map((r) => r.outcome)).toEqual(["escaped"]);
    expect(inj.data.mode).toBe("read-only");
    const checkout = inj.data.results.filter((r) => r.method === "POST");
    expect(checkout.length).toBeGreaterThan(0);
    expect(checkout.every((r) => r.outcome === "skipped")).toBe(true);
    // two probes per tested target, plus the browser check of the escaped search marker
    const probes = inj.data.results.filter((r) => r.outcome !== "skipped").length;
    expect(inj.data.requestsSent).toBeGreaterThanOrEqual(probes + 1);
  });

  it("injection: the product page gives sql-error", () => {
    const inj = read<InjectionData>(1, "injection");
    const sql = inj.findings.filter((f) => f.ruleId === "injection:sql-error");
    expect(sql.map((f) => new URL(f.url!).pathname)).toEqual(["/qa/sec/product"]);
    expect(inj.data.results.some((r) => r.payloadKind === "sql-quote" && r.outcome === "sql-error" && r.status === 500)).toBe(true);
    // the SQL error is not reported a second time as a plain server error
    expect(inj.findings.filter((f) => f.ruleId === "injection:server-error")).toEqual([]);
  });

  it("rate-limits: /qa/sec/login throttled at attempt 6 after exactly 10 attempts", () => {
    const rl = read<RateLimitsData>(1, "rate-limits");
    expect(rl.data.results).toHaveLength(1);
    expect(rl.data.results[0]).toMatchObject({ attempts: 10, throttled: true, firstThrottledAt: 6, signal: "429", login: true });
    expect(rl.data.results[0].statuses).toEqual([401, 401, 401, 401, 401, 429, 429, 429, 429, 429]);
    expect(rl.data.requestsSent).toBe(10);
    expect(rl.findings).toEqual([]);
    expect(site.requests.filter((r) => r === "POST /qa/sec/login")).toHaveLength(10);
  });

  it("rate-limits: /qa/app/login is flagged as not throttled", () => {
    const rl = read<RateLimitsData>(2, "rate-limits");
    expect(rl.data.results).toHaveLength(1);
    expect(rl.data.results[0]).toMatchObject({ attempts: 10, throttled: false, firstThrottledAt: null });
    expect(rl.data.results[0].statuses.every((s) => s === 401)).toBe(true);
    expect(rl.findings.map((f) => [f.ruleId, f.severity])).toEqual([["rate-limits:no-throttling", "moderate"]]);
    expect(site.requests.filter((r) => r === "POST /qa/app/login")).toHaveLength(10);
  });

  it("safety: no dangerous request, no mutation besides the rate-limit attempts", () => {
    expect(site.dangerousHits).toEqual([]);
    expect(site.mutations.filter((m) => m !== "POST /qa/sec/login" && m !== "POST /qa/app/login")).toEqual([]);
    expect(site.requests.filter((r) => r.endsWith("/logout"))).toEqual([]);
  });

  it("no session cookie value anywhere in the run folders (results, events, reports)", () => {
    for (const r of runs) {
      expect(fs.existsSync(path.join(r.dir, "report", "report.json"))).toBe(true);
      for (const file of allFiles(r.dir)) {
        const buf = fs.readFileSync(file);
        expect({ file, hit: buf.includes("demo-session") }).toEqual({ file, hit: false });
      }
    }
  });

  it("intrusive actions without the opt-in or the typed hostname are refused by createRun", () => {
    const base = { url: `${site.url}qa/sec/`, actions: [{ id: "rate-limits" }], attestation: true };
    expect(() => manager.createRun(base)).toThrow(RunRequestError);
    expect(() => manager.createRun(base)).toThrow(/Run intrusive tests against this site/);
    expect(() => manager.createRun({ ...base, optIns: { intrusive: true } })).toThrow(/Type the hostname/);
    expect(() => manager.createRun({ ...base, optIns: { intrusive: true }, confirmHost: "example.com" })).toThrow(RunRequestError);
    for (const id of ["idor", "injection", "rate-limits"]) {
      expect(() => manager.createRun({ ...base, actions: [{ id }] })).toThrow(RunRequestError);
    }
  });
});

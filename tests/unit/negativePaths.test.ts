import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { negativePathsAction } from "@/lib/actions/builtin/negative-paths";
import type { FlowEdge, FlowsData } from "@/lib/actions/results";
import { saveProfile } from "@/lib/auth/store";
import { QA_SESSION_COOKIE, startFixtureSite, FixtureSite } from "../fixtures/site";
import { stubCtx } from "./flowsCtx";
import { useTempDataDir } from "./helpers";

const edge = (id: string, from: string, to: string | null, label: string, extra: Partial<FlowEdge> = {}): FlowEdge => ({
  id,
  from,
  to,
  kind: "click",
  label,
  locator: `role=button[name="${label}"]`,
  status: "explored",
  urlChanged: false,
  modalOpened: false,
  domChanged: false,
  network: [],
  ...extra,
});

describe("negative-paths (read-only, logged in)", () => {
  let site: FixtureSite;
  let flows: FlowsData;
  beforeAll(async () => {
    site = await startFixtureSite();
    useTempDataDir();
    saveProfile("qa", { cookies: [{ ...QA_SESSION_COOKIE, domain: "127.0.0.1", path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" }], origins: [] }, "imported");
    const u = (p: string) => `${site.url}qa/app/${p}`;
    const st = (id: string, kind: "page" | "modal" | "state", url: string, depth: number, clicks: string[] = [], marker?: string) =>
      ({ id, kind, url, title: id, domSignature: id, depth, replay: { url, clicks }, ...(marker ? { marker } : {}) }) as FlowsData["states"][number];
    flows = {
      mode: "read-only",
      identity: { profile: "qa" },
      states: [
        st("dash", "page", u("dashboard"), 0),
        st("shop", "page", u("shop"), 0),
        st("dash~help", "modal", u("dashboard"), 1, ['role=button[name="Open help"]'], "role=dialog"),
        st("dash~sub", "state", u("dashboard"), 1, []),
      ],
      edges: [
        edge("fe1", "dash", "dash~help", "Open help", { modalOpened: true }),
        edge("fe2", "shop", "shop", "Add to cart", { network: [{ method: "POST", url: u("api/cart"), status: null, blocked: true }] }),
        edge("fe3", "dash", "dash~sub", "Save settings", { kind: "submit", domChanged: true }), // a submit flow: not covered in read-only
      ],
      stats: { states: 4, explored: 3, skippedDangerous: 0, skippedLimit: 0, failed: 0, blockedRequests: 1, mutatingRequestsSent: 0 },
    };
  });
  afterAll(() => site?.close());

  it("covers reload, expired session and double clicks; flags the duplicate cart POST without sending it", async () => {
    const { ctx, findings } = stubCtx({ actionId: "negative-paths", url: `${site.url}qa/app/`, artifacts: { flows }, authProfile: "qa" });
    const data = await negativePathsAction.run!(ctx, { maxFlows: 10 });
    const byKind = (k: string) => data.scenarios.filter((s) => s.kind === k);
    expect(byKind("reload").map((s) => s.passed)).toEqual([true]);
    expect(byKind("expired-session")).toEqual([expect.objectContaining({ passed: true, note: expect.stringContaining("/qa/app/login") })]);
    expect(byKind("double-submit").find((s) => s.note?.includes("Add to cart"))?.passed).toBe(false);
    expect(findings.map((f) => f.ruleId)).toEqual(["negative-paths:duplicate-request"]);
    // the submit flow is not covered in read-only mode
    expect(data.tests.every((t) => !t.steps.some((s) => s.op === "submit"))).toBe(true);
    expect(data.tests.length).toBe(data.records.length);
    expect(site.mutations).toEqual([]);
    expect(site.dangerousHits).toEqual([]);
  }, 90_000);

  it("skips the expired-session scenario without a login session", async () => {
    const { ctx } = stubCtx({ actionId: "negative-paths", url: `${site.url}qa/app/`, artifacts: { flows: { ...flows, edges: [] } } });
    const data = await negativePathsAction.run!(ctx, { maxFlows: 10 });
    expect(data.scenarios).toEqual([]);
  });
});

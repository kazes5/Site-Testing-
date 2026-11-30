import path from "path";
import { describe, expect, it } from "vitest";
import { isValidRunId, newRunId, resolveInside } from "@/lib/runs/paths";

describe("run paths", () => {
  it("accepts v1 and v2 run ids and rejects traversal", () => {
    expect(isValidRunId("run-1700000000000")).toBe(true);
    expect(isValidRunId(newRunId())).toBe(true);
    expect(isValidRunId("../etc")).toBe(false);
    expect(isValidRunId("run-../x")).toBe(false);
    expect(isValidRunId("run-a/b")).toBe(false);
    expect(isValidRunId(undefined)).toBe(false);
  });

  it("resolveInside keeps paths strictly inside the root", () => {
    const root = path.resolve("/data/runs/run-1");
    expect(resolveInside(root, "screenshots/home.png")).toBe(path.join(root, "screenshots/home.png"));
    expect(resolveInside(root, "../run-2/run.json")).toBeNull();
    expect(resolveInside(root, "../../settings.json")).toBeNull();
    expect(resolveInside(root, "/etc/passwd")).toBeNull();
    expect(resolveInside(root, "")).toBeNull();
    // the v1 bug: a sibling with the same prefix must not pass
    expect(resolveInside("/data/runs", "../runs-x/secret")).toBeNull();
  });
});

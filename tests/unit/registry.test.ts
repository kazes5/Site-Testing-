import { describe, expect, it } from "vitest";
import { ActionRegistry } from "@/lib/actions/registry";
import type { ActionDefinition } from "@/lib/actions/types";

function def(id: string, dependsOn: string[] = [], kind: ActionDefinition["kind"] = "site"): ActionDefinition {
  return {
    id,
    label: id,
    description: "",
    category: "Functional",
    kind,
    risk: "passive",
    dependsOn,
    defaultOptions: {},
    ...(kind === "page-collector" ? { collector: () => ({ afterLoad: async () => {}, finalize: () => null }) } : { run: async () => null }),
  };
}

function registry(...defs: ActionDefinition[]) {
  const r = new ActionRegistry();
  defs.forEach((d) => r.register(d));
  return r;
}

describe("action registry", () => {
  it("adds prerequisites automatically and orders dependencies first", () => {
    const r = registry(def("discover", [], "foundation"), def("extract", ["discover"], "page-collector"), def("forms", ["extract"]), def("links", ["discover"]));
    const { order, autoIncluded } = r.resolve(["forms", "links"]);
    expect(order.map((d) => d.id)).toEqual(["discover", "extract", "forms", "links"]);
    expect([...autoIncluded].sort()).toEqual(["discover", "extract"]);
  });

  it("does not duplicate shared dependencies", () => {
    const r = registry(def("a", [], "foundation"), def("b", ["a"]), def("c", ["a", "b"]));
    expect(r.resolve(["c", "b", "a"]).order.map((d) => d.id)).toEqual(["a", "b", "c"]);
  });

  it("rejects unknown actions, cycles and empty selections", () => {
    const r = registry(def("x", ["y"]), def("y", ["x"]), def("z", ["missing"]));
    expect(() => r.resolve(["x"])).toThrow(/cycle: x → y → x/);
    expect(() => r.resolve(["z"])).toThrow(/Unknown action "missing" \(required by z\)/);
    expect(() => r.resolve([])).toThrow(/at least one/);
  });

  it("requires page collectors to hang off exactly one foundation action", () => {
    const r = registry(def("site"), def("bad", ["site"], "page-collector"));
    expect(() => r.resolve(["bad"])).toThrow(/exactly one foundation/);
  });

  it("validates definitions on register", () => {
    const r = new ActionRegistry();
    r.register(def("a"));
    expect(() => r.register(def("a"))).toThrow(/already registered/);
    expect(() => r.register({ ...def("b"), run: undefined })).toThrow(/must define run/);
  });
});

describe("soft ordering (runsAfter)", () => {
  it("orders after selected actions without adding or requiring them", () => {
    const r = registry(def("discover", [], "foundation"), def("smoke", ["discover"]), def("links", ["discover"]), {
      ...def("export", ["discover"]),
      runsAfter: ["smoke", "links"],
    });
    expect(r.resolve(["export", "smoke"]).order.map((d) => d.id)).toEqual(["discover", "smoke", "export"]);
    expect(r.resolve(["export"]).order.map((d) => d.id)).toEqual(["discover", "export"]);
    expect(r.resolve(["export", "links", "smoke"]).order.map((d) => d.id)).toEqual(["discover", "smoke", "links", "export"]);
  });
});

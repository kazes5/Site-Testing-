import fs from "fs";
import path from "path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { GET, PUT } from "@/app/api/settings/route";
import { loadSettings } from "@/lib/safety/settings";
import { useTempDataDir } from "./helpers";

let dir = "";
beforeEach(() => {
  dir = useTempDataDir();
});

const put = (body: unknown) =>
  PUT(new NextRequest("http://localhost/api/settings", { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json" } }));

describe("settings API", () => {
  it("GET returns the defaults when nothing is saved", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hostLabels: {}, denylistExtra: [], allowlistExtra: [] });
  });

  it("PUT saves a full AppSettings body and GET returns it", async () => {
    const settings = { hostLabels: { "staging.example.com": "staging", "127.0.0.1": "demo" }, denylistExtra: ["archive"], allowlistExtra: ["remove filter"] };
    const res = await put(settings);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(settings);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf-8"))).toEqual(settings);
    expect(loadSettings()).toEqual(settings);
    expect(await (await GET()).json()).toEqual(settings);
  });

  it("PUT rejects invalid values with 400 { error, errors[] } and keeps the old settings", async () => {
    await put({ hostLabels: { "a.test": "demo" }, denylistExtra: [], allowlistExtra: [] });
    const res = await put({ hostLabels: { "b.test": "qa" }, denylistExtra: [""], allowlistExtra: [] });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.errors.length).toBe(2);
    expect(body.error).toBe(body.errors[0]);
    expect(body.errors.join("\n")).toMatch(/hostLabels\.b\.test/);
    expect(body.errors.join("\n")).toMatch(/denylistExtra\.0/);
    expect(loadSettings().hostLabels).toEqual({ "a.test": "demo" });
  });

  it("PUT requires the full body and valid JSON", async () => {
    const partial = await put({ hostLabels: {} });
    expect(partial.status).toBe(400);
    expect((await partial.json()).errors).toEqual(["denylistExtra: Required", "allowlistExtra: Required"]);
    const bad = await put("{not json");
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/JSON object/);
    const arr = await put([]);
    expect(arr.status).toBe(400);
  });
});

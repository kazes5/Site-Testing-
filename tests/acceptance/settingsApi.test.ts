// Acceptance: GET/PUT /api/settings (dev B), calling the route handlers directly.
// The route module is imported at runtime so this file type-checks before it exists.
import fs from "fs";
import os from "os";
import path from "path";
import { beforeAll, describe, expect, it } from "vitest";
import { evaluateRunSafety } from "@/lib/safety/gate";
import { AppSettings, loadSettings } from "@/lib/safety/settings";
import { importAtRuntime } from "./helpers";

type Handler = (req: Request) => Promise<Response>;
interface SettingsRoute {
  GET: (req?: Request) => Promise<Response>;
  PUT: Handler;
}

let dataDir = "";
let route: SettingsRoute;

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "se-qa-settings-"));
  process.env.SE_DATA_DIR = dataDir;
  route = await importAtRuntime<SettingsRoute>("src/app/api/settings/route.ts");
});

const put = (body: string) =>
  route.PUT(new Request("http://localhost:3203/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body }));
const get = () => route.GET(new Request("http://localhost:3203/api/settings"));

const VALID: AppSettings = {
  hostLabels: { "127.0.0.1": "demo", "staging.example.com": "staging" },
  denylistExtra: ["archive"],
  allowlistExtra: ["remove filter"],
};

describe("settings API", () => {
  it("exports GET and PUT handlers", () => {
    expect(typeof route.GET).toBe("function");
    expect(typeof route.PUT).toBe("function");
  });

  it("GET returns the defaults when nothing is saved", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hostLabels: {}, denylistExtra: [], allowlistExtra: [] });
  });

  it("PUT with a full AppSettings body saves it and returns the saved settings", async () => {
    const res = await put(JSON.stringify(VALID));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(VALID);
    expect(JSON.parse(fs.readFileSync(path.join(dataDir, "settings.json"), "utf-8"))).toEqual(VALID);
    expect(loadSettings()).toEqual(VALID);
    const again = await get();
    expect(await again.json()).toEqual(VALID);
  });

  it("the saved host label drives the safety gate", () => {
    const d = evaluateRunSafety({ url: "http://127.0.0.1:9999/qa/", actions: [{ id: "form-validation", risk: "interactive" }], attestation: true, settings: loadSettings() });
    expect(d.ok && d.decision).toMatchObject({ hostLabel: "demo", interactiveMode: "full" });
  });

  it("PUT with an invalid label → 400 { error, errors[] } and nothing saved", async () => {
    const res = await put(JSON.stringify({ ...VALID, hostLabels: { "example.com": "prod" } }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(typeof body.error).toBe("string");
    expect(Array.isArray(body.errors)).toBe(true);
    expect(body.errors.length).toBeGreaterThan(0);
    expect(JSON.stringify(body.errors)).toMatch(/hostLabels|production|staging|demo/);
    expect(loadSettings()).toEqual(VALID);
  });

  it("PUT with wrong types → 400", async () => {
    const res = await put(JSON.stringify({ hostLabels: [], denylistExtra: "delete", allowlistExtra: [1] }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.errors.length).toBeGreaterThan(0);
    expect(loadSettings()).toEqual(VALID);
  });

  it("PUT with malformed JSON → 400", async () => {
    const res = await put("{not json");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(typeof body.error).toBe("string");
    expect(Array.isArray(body.errors)).toBe(true);
  });

  it("PUT can clear the labels again", async () => {
    const res = await put(JSON.stringify({ hostLabels: {}, denylistExtra: [], allowlistExtra: [] }));
    expect(res.status).toBe(200);
    expect(loadSettings().hostLabels).toEqual({});
  });
});

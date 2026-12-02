import fs from "fs";
import path from "path";
import { NextRequest } from "next/server";
import { chromium } from "playwright";
import { beforeEach, describe, expect, it } from "vitest";
import { GET } from "@/app/api/auth-profiles/route";
import { POST as importRoute } from "@/app/api/auth-profiles/import/route";
import { DELETE } from "@/app/api/auth-profiles/[name]/route";
import { recordProfile, recordSession } from "@/lib/auth/record";
import { AuthProfileError, listProfiles, parseImport, readStorageState, saveProfile } from "@/lib/auth/store";
import { authContextOptions } from "@/lib/browserContext";
import { useTempDataDir } from "./helpers";

const SECRET = "s3cr3t-cookie-value";
let dir = "";
beforeEach(() => {
  dir = useTempDataDir();
});

const post = (body: unknown) =>
  importRoute(new NextRequest("http://localhost/api/auth-profiles/import", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));

describe("auth profile store", () => {
  it("imports a cookies list (domain or url) and a storageState", () => {
    const s = parseImport({ cookies: [{ name: "a", value: SECRET, domain: "example.com" }, { name: "b", value: "x", url: "https://shop.example.com/x" }] });
    expect(s.cookies).toEqual([
      expect.objectContaining({ name: "a", domain: "example.com", path: "/", secure: false, sameSite: "Lax", expires: -1 }),
      expect.objectContaining({ name: "b", domain: "shop.example.com", secure: true }),
    ]);
    const st = parseImport({ storageState: { cookies: [], origins: [{ origin: "https://app.example.com", localStorage: [{ name: "token", value: SECRET }] }] } });
    expect(st.origins).toHaveLength(1);
  });

  it("rejects invalid input with every error listed", () => {
    expect(() => parseImport({})).toThrow(AuthProfileError);
    try {
      parseImport({ cookies: [{ name: "", value: 1 }, { name: "ok", value: "v" }] });
      expect.unreachable();
    } catch (err) {
      expect((err as AuthProfileError).errors).toEqual(["cookies[0].name: required", "cookies[0].value: required (a string)", "cookies[0]: needs a domain or a url", "cookies[1]: needs a domain or a url"]);
    }
    expect(() => parseImport({ cookies: [] })).toThrow(/empty/);
  });

  it("saves metadata without values, lists and deletes", () => {
    const meta = saveProfile("my-site", parseImport({ cookies: [{ name: "sid", value: SECRET, domain: ".example.com", secure: true }] }), "imported");
    expect(meta).toMatchObject({ name: "my-site", source: "imported", cookieCount: 1, origins: ["https://example.com"] });
    expect(fs.readFileSync(path.join(dir, "auth", "my-site.meta.json"), "utf-8")).not.toContain(SECRET);
    expect(readStorageState("my-site")?.cookies[0].value).toBe(SECRET);
    expect(listProfiles().map((p) => p.name)).toEqual(["my-site"]);
    expect(authContextOptions({ authProfile: "my-site" }).storageState?.cookies).toHaveLength(1);
    expect(authContextOptions({ authProfile: null })).toEqual({});
    expect(() => saveProfile("Bad Name", { cookies: [], origins: [] }, "imported")).toThrow(AuthProfileError);
  });

  it("a run whose profile is gone fails clearly", () => {
    expect(() => authContextOptions({ authProfile: "missing" })).toThrow(/Login session "missing" not found/);
  });
});

describe("auth profile API", () => {
  it("import → GET → DELETE, never returning cookie values", async () => {
    const res = await post({ name: "qa", cookies: [{ name: "qa_session", value: SECRET, domain: "127.0.0.1" }] });
    expect(res.status).toBe(200);
    const text = JSON.stringify(await res.json());
    expect(text).not.toContain(SECRET);
    const list = await (await GET()).json();
    expect(list.profiles).toEqual([expect.objectContaining({ name: "qa", cookieCount: 1, origins: ["http://127.0.0.1"] })]);
    expect(JSON.stringify(list)).not.toContain(SECRET);
    const del = await DELETE(new NextRequest("http://localhost/api/auth-profiles/qa", { method: "DELETE" }), { params: { name: "qa" } });
    expect(del.status).toBe(200);
    expect((await (await GET()).json()).profiles).toEqual([]);
    expect((await DELETE(new NextRequest("http://localhost/x", { method: "DELETE" }), { params: { name: "qa" } })).status).toBe(404);
  });

  it("400 { error, errors[] } for a bad name and a bad body", async () => {
    const res = await post({ name: "No!", cookies: "nope" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.errors).toEqual([expect.stringMatching(/^name:/), expect.stringMatching(/^cookies:/)]);
    expect(body.error).toBe(body.errors[0]);
  });
});

describe("recording a session (save logic, headless)", () => {
  it("saves the last storageState when the user closes the window", async () => {
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      const recorded = recordSession(context, { pollMs: 50 });
      await context.addCookies([{ name: "sid", value: SECRET, domain: "example.com", path: "/" }]);
      await page.close(); // the user closes the last window
      const state = await recorded;
      expect(state.cookies.map((c) => c.name)).toEqual(["sid"]);
    } finally {
      await browser.close();
    }
  });

  it("recordProfile stores the session as a recorded profile", async () => {
    const meta = await recordProfile("rec", "http://127.0.0.1:1/login", {
      launch: () => chromium.launch(),
      onReady: async (context) => {
        await context.addCookies([{ name: "sid", value: SECRET, domain: "127.0.0.1", path: "/" }]);
        await context.pages()[0].close();
      },
    });
    expect(meta).toMatchObject({ name: "rec", source: "recorded", cookieCount: 1 });
    expect(JSON.stringify(meta)).not.toContain(SECRET);
  });
});

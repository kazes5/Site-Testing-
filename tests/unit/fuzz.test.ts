import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fuzzAction, fuzzPayloads } from "@/lib/actions/builtin/fuzz";
import type { ExtractData, FieldRecord, FormRecord } from "@/lib/extract/types";
import { startFixtureSite, FixtureSite } from "../fixtures/site";
import { stubCtx } from "./flowsCtx";
import { useTempDataDir } from "./helpers";

const field = (name: string, type: string, locator: string): FieldRecord => ({
  locator,
  label: name,
  name,
  id: null,
  tag: "input",
  type,
  required: true,
  disabled: false,
  visible: true,
  constraints: {},
});
const form = (id: string, action: string, fields: FieldRecord[], submit: string): FormRecord => ({
  id,
  locator: `#${id}`,
  name: null,
  action,
  method: "POST",
  enctype: null,
  fields,
  hiddenFieldCount: 0,
  submit: { locator: `role=button[name="${submit}"]`, label: submit },
});

describe("fuzz payloads", () => {
  it("cover long text, emoji, RTL/zero-width, the HTML marker, quotes and whitespace", () => {
    const p = fuzzPayloads("qa123", 1000);
    expect(p.map((x) => x.id)).toEqual(["long-text", "emoji", "rtl-zero-width", "html-marker", "quotes", "whitespace"]);
    expect(p[0].value).toHaveLength(1000);
    expect(p[3].value).toBe('<b data-qa-fuzz="qa123">qa-fuzz</b>');
    expect(p[2].value).toMatch(/​/);
  });
});

describe("fuzz safety (read-only)", () => {
  let site: FixtureSite;
  beforeAll(async () => {
    site = await startFixtureSite();
    useTempDataDir();
  });
  afterAll(() => site?.close());

  it("never submits a POST form, skips password fields and dangerous forms", async () => {
    const login = `${site.url}qa/app/login`;
    const extract: ExtractData = {
      pages: {
        login: { url: login, forms: [form("login", login, [field("username", "text", "#u"), field("password", "password", "#p")], "Log in")], looseFields: [], elements: [], truncated: false },
        checkout: { url: `${site.url}qa/app/checkout`, forms: [form("checkout", `${site.url}qa/app/order`, [field("address", "text", "#addr")], "Place order")], looseFields: [], elements: [], truncated: false },
      },
      totals: { pages: 2, forms: 2, fields: 3, buttons: 0, links: 0, globalElements: 0 },
    };
    const { ctx, events } = stubCtx({ actionId: "fuzz", url: `${site.url}qa/app/`, artifacts: { extract } });
    const data = await fuzzAction.run!(ctx, { maxFields: 15, longLength: 300 });
    expect(data.mode).toBe("read-only");
    expect(data.fields.map((f) => [f.formId, f.field, f.problems])).toEqual([["login", "username", 0]]);
    expect(events).toContainEqual(expect.objectContaining({ type: "action_skipped_dangerous", label: "Place order" }));
    expect(data.records).toEqual([expect.objectContaining({ status: "passed" })]);
    expect(site.mutations).toEqual([]);
    expect(site.dangerousHits).toEqual([]);
    expect(site.requests).not.toContain("GET /qa/app/checkout");
  }, 90_000);
});

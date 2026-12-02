// E2E: Settings page — add a host label, save, reload, still there. Restores defaults afterwards
// so the other specs keep running against a production-labelled fixture.
//
// Markup (as built): "Add host" appends an editable row to .settings-table; each row has a
// text input labelled "Host, row N" and a select labelled "Label for <host|row N>"; "Save"
// submits the whole form.
import { expect, test } from "./helpers";

const DEFAULTS = { hostLabels: {}, denylistExtra: [], allowlistExtra: [] };

test.afterEach(async ({ request }) => {
  await request.put("/api/settings", { data: DEFAULTS });
});

test("settings: add host label 127.0.0.1 = demo, save, reload, still there", async ({ page, request }) => {
  await request.put("/api/settings", { data: DEFAULTS });
  await page.goto("/settings");
  const form = page.locator("form.settings-form");
  await expect(form).toBeVisible();

  await form.getByRole("button", { name: /^Add( host)?$/ }).click();
  const host = form.getByLabel(/^Host/).last();
  await host.fill("127.0.0.1");
  await form.getByLabel(/^Label for/).last().selectOption("demo");
  await page.getByRole("button", { name: /^Save/ }).click();

  // saved on the server
  await expect
    .poll(async () => ((await (await request.get("/api/settings")).json()) as { hostLabels: Record<string, string> }).hostLabels["127.0.0.1"])
    .toBe("demo");

  await page.reload();
  const table = page.locator(".settings-table");
  await expect(table.getByLabel(/^Host/)).toHaveCount(1);
  await expect(table.getByLabel(/^Host/)).toHaveValue("127.0.0.1");
  await expect(table.getByLabel(/^Label for/)).toHaveValue("demo");
});

test("settings: an empty host is not saved", async ({ page, request }) => {
  await request.put("/api/settings", { data: DEFAULTS });
  await page.goto("/settings");
  const form = page.locator("form.settings-form");
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: /^Add( host)?$/ }).click();
  await form.getByLabel(/^Host/).last().fill("");
  await page.getByRole("button", { name: /^Save/ }).click();
  await page.waitForTimeout(500);
  const saved = (await (await request.get("/api/settings")).json()) as { hostLabels: Record<string, string> };
  expect(Object.keys(saved.hostLabels)).not.toContain("");
});

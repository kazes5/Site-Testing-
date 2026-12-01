// E2E: Settings page — add a host label, save, reload, still there. Restores defaults afterwards
// so the other specs keep running against a production-labelled fixture.
import { expect, test } from "./helpers";

const DEFAULTS = { hostLabels: {}, denylistExtra: [], allowlistExtra: [] };

test.afterEach(async ({ request }) => {
  await request.put("/api/settings", { data: DEFAULTS });
});

test("settings: add host label 127.0.0.1 = demo, save, reload, still there", async ({ page, request }) => {
  await request.put("/api/settings", { data: DEFAULTS });
  await page.goto("/settings");
  const form = page.locator(".settings-form");
  await expect(form).toBeVisible();

  await form.getByLabel(/^Host/).fill("127.0.0.1");
  await form.getByLabel(/^Label/).selectOption("demo");
  await form.getByRole("button", { name: /^Add( host)?$/ }).click();
  const table = page.locator(".settings-table");
  await expect(table).toContainText("127.0.0.1");
  await page.getByRole("button", { name: /^Save/ }).click();

  // saved on the server
  await expect
    .poll(async () => ((await (await request.get("/api/settings")).json()) as { hostLabels: Record<string, string> }).hostLabels["127.0.0.1"])
    .toBe("demo");

  await page.reload();
  const row = page.locator(".settings-table tr", { hasText: "127.0.0.1" });
  await expect(row).toHaveCount(1);
  // the label shows as text or as the selected option of an inline select
  const shown = await row.evaluate((tr) => {
    const select = tr.querySelector("select") as HTMLSelectElement | null;
    return (select ? select.value : "") + " " + (tr.textContent ?? "");
  });
  expect(shown).toMatch(/demo/i);
});

test("settings: an empty host is not saved", async ({ page, request }) => {
  await page.goto("/settings");
  const form = page.locator(".settings-form");
  await expect(form).toBeVisible();
  const add = form.getByRole("button", { name: /^Add( host)?$/ });
  await form.getByLabel(/^Host/).fill("");
  if (await add.isEnabled()) await add.click();
  await expect(page.locator(".settings-table tr", { hasText: /^\s*demo\s*$/ })).toHaveCount(0);
  const saved = (await (await request.get("/api/settings")).json()) as { hostLabels: Record<string, string> };
  expect(Object.keys(saved.hostLabels)).not.toContain("");
});

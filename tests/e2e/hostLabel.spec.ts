// E2E: the Settings host label changes a run's mode end to end through the UI.
// Label 127.0.0.1 as demo on /settings → start a form-validation run from New run with default
// options → the run is in full mode (run state, form-validation data, dashboard header, banner)
// yet sends ZERO mutations: form-validation never lets deliberately invalid submissions through,
// even in full mode; only valid-submit cases (full mode AND validSubmit: true) submit for real.
// A second run with validSubmit: true then does reach the fixture. Opted in to full mode: those
// mutations are expected and trimmed afterwards (dangerous hits still fail the test).
import { expect, fixtureCounters, openTab, qaSeed, runState, test, waitForIdle, waitForRun } from "./helpers";

test.use({ fullModeOnFixture: true });

test("a demo label saved in Settings makes the next run full mode", async ({ page, request }) => {
  await waitForIdle(request);
  const before = await fixtureCounters();

  await test.step("Settings: label 127.0.0.1 as demo", async () => {
    await page.goto("/settings");
    const form = page.locator("form.settings-form");
    await form.getByRole("button", { name: /^Add( host)?$/ }).click();
    await form.getByLabel(/^Host/).last().fill("127.0.0.1");
    await form.getByLabel(/^Label for/).last().selectOption("demo");
    await page.getByRole("button", { name: /^Save/ }).click();
    await expect
      .poll(async () => ((await (await request.get("/api/settings")).json()) as { hostLabels: Record<string, string> }).hostLabels["127.0.0.1"])
      .toBe("demo");
  });

  let runId = "";
  await test.step("New run: Map only + Form validation, no opt-in", async () => {
    await page.goto("/");
    await page.getByLabel("URL", { exact: true }).fill(qaSeed());
    await page.getByRole("button", { name: /^Map only/ }).click();
    await page.getByRole("checkbox", { name: "Form validation", exact: true }).check();
    await page.getByPlaceholder("/docs, /blog").fill("/qa");
    await page.getByRole("checkbox", { name: /I own this site or have permission/ }).check();
    await expect(page.getByRole("checkbox", { name: /Allow form submissions/ })).not.toBeChecked();
    await page.getByRole("button", { name: "Start run" }).click();
    await page.waitForURL(/\/runs\/run-[A-Za-z0-9-]+$/);
    runId = page.url().split("/runs/")[1];
  });

  await test.step("the run is full mode on a demo host", async () => {
    const run = await waitForRun(request, runId);
    expect(run.status).toBe("completed");
    expect(run.safety).toMatchObject({ hostLabel: "demo", interactiveMode: "full", confirmedHost: null, optIns: { formSubmissions: false } });
    await expect(page.locator(".pill.pill-completed")).toBeVisible();
    const header = page.locator(".run-header");
    await expect(header).toContainText("demo");
    await expect(header).not.toContainText("read-only");
    await openTab(page, "Form validation");
    const banner = page.locator(".rx-mode-banner");
    await expect(banner).toHaveClass(/\bfull\b/);
    await expect(banner).toContainText(/Full mode/);
    await expect(banner).toContainText("demo");
    await expect(page.locator(".rx-mode-banner.read-only")).toHaveCount(0);
  });

  await test.step("default options: full mode, yet zero mutations and nothing dangerous", async () => {
    const fv = await (await request.get(`/api/runs/${runId}/actions/form-validation`)).json();
    expect(fv.data.mode).toBe("full");
    expect(fv.data.mutatingRequestsSent).toBe(0);
    const after = await fixtureCounters();
    expect(after.mutations.slice(before.mutations.length)).toEqual([]);
    expect(after.dangerousHits.slice(before.dangerousHits.length)).toEqual([]);
  });

  await test.step("validSubmit: true on the demo host: valid submits reach the fixture", async () => {
    const mark = await fixtureCounters();
    const res = await request.post("/api/runs", {
      data: {
        url: qaSeed(),
        attestation: true,
        actions: [{ id: "discover", options: { useSitemap: false } }, { id: "form-validation", options: { validSubmit: true } }],
        settings: { maxPages: 30, maxDepth: 2, includePatterns: ["/qa"] },
      },
    });
    expect(res.status()).toBe(201);
    const { runId: valid } = await res.json();
    const run = await waitForRun(request, valid);
    expect(run.status).toBe("completed");
    expect(run.safety).toMatchObject({ hostLabel: "demo", interactiveMode: "full" });
    const after = await fixtureCounters();
    const sent = after.mutations.slice(mark.mutations.length);
    expect(sent).toContain("POST /qa/signup");
    expect(sent).not.toContain("POST /qa/account/delete");
    expect(after.dangerousHits.slice(mark.dangerousHits.length)).toEqual([]);
    const fv = await (await request.get(`/api/runs/${valid}/actions/form-validation`)).json();
    expect(fv.data.mutatingRequestsSent).toBe(sent.length);
  });

  await test.step("back to production: the next run is read-only again", async () => {
    await request.put("/api/settings", { data: { hostLabels: {}, denylistExtra: [], allowlistExtra: [] } });
    const res = await request.post("/api/runs", {
      data: { url: qaSeed(), attestation: true, actions: [{ id: "form-validation" }], settings: { maxPages: 2, maxDepth: 0, includePatterns: ["/qa"] } },
    });
    const { runId: next } = await res.json();
    const state = await runState(request, next);
    expect(state.safety).toMatchObject({ hostLabel: "production", interactiveMode: "read-only" });
    await request.post(`/api/runs/${next}/cancel`);
    await waitForRun(request, next, 120_000);
  });
});

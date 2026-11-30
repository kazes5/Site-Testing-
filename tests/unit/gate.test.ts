import { describe, expect, it } from "vitest";
import { evaluateRunSafety } from "@/lib/safety/gate";
import { hostLabelFor } from "@/lib/safety/settings";

const settings = { hostLabels: { "parabank.parasoft.com": "demo" as const }, denylistExtra: [], allowlistExtra: [] };
const passive = [{ id: "discover", risk: "passive" as const }];
const interactive = [...passive, { id: "form-validation", risk: "interactive" as const }];
const intrusive = [...passive, { id: "injection", label: "Injection & XSS", risk: "intrusive" as const }];

describe("safety gate", () => {
  it("requires the permission attestation and an http(s) URL", () => {
    const r = evaluateRunSafety({ url: "ftp://x.com", actions: passive, attestation: false, settings });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toHaveLength(2);
  });

  it("runs passive actions on production with interactive actions read-only", () => {
    const r = evaluateRunSafety({ url: "https://shop.example.com/", actions: interactive, attestation: true, settings });
    expect(r.ok && r.decision).toMatchObject({ hostLabel: "production", interactiveMode: "read-only", intrusiveAllowed: false });
  });

  it("refuses intrusive actions unless asked for in this run with the hostname confirmed", () => {
    const base = { url: "https://shop.example.com/", actions: intrusive, attestation: true, settings };
    const noOptIn = evaluateRunSafety(base);
    expect(noOptIn.ok).toBe(false);
    if (!noOptIn.ok) expect(noOptIn.errors[0]).toContain("Injection & XSS");

    const noConfirm = evaluateRunSafety({ ...base, optIns: { intrusive: true } });
    expect(noConfirm.ok).toBe(false);

    const wrongHost = evaluateRunSafety({ ...base, optIns: { intrusive: true }, confirmHost: "example.com" });
    expect(wrongHost.ok).toBe(false);

    const ok = evaluateRunSafety({ ...base, optIns: { intrusive: true }, confirmHost: " Shop.Example.com " });
    expect(ok.ok && ok.decision).toMatchObject({ intrusiveAllowed: true, confirmedHost: "shop.example.com", hostLabel: "production" });
  });

  it("lifts read-only mode on production only with a confirmed form-submissions opt-in", () => {
    const base = { url: "https://shop.example.com/", actions: interactive, attestation: true, settings };
    expect(evaluateRunSafety({ ...base, optIns: { formSubmissions: true } }).ok).toBe(false);
    const ok = evaluateRunSafety({ ...base, optIns: { formSubmissions: true }, confirmHost: "shop.example.com" });
    expect(ok.ok && ok.decision.interactiveMode).toBe("full");
  });

  it("uses full interactive mode on demo/staging hosts, still gating intrusive actions", () => {
    const r = evaluateRunSafety({ url: "https://parabank.parasoft.com/parabank", actions: interactive, attestation: true, settings });
    expect(r.ok && r.decision).toMatchObject({ hostLabel: "demo", interactiveMode: "full" });
    expect(evaluateRunSafety({ url: "https://parabank.parasoft.com/", actions: intrusive, attestation: true, settings }).ok).toBe(false);
  });

  it("matches host labels with or without www", () => {
    const s = { ...settings, hostLabels: { "example.com": "staging" as const } };
    expect(hostLabelFor("www.example.com", s)).toBe("staging");
    expect(hostLabelFor("EXAMPLE.com.", s)).toBe("staging");
    expect(hostLabelFor("other.com", s)).toBe("production");
  });
});

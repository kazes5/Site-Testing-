import { describe, expect, it } from "vitest";
import { DangerousActionGuard } from "@/lib/safety/guard";

const guard = new DangerousActionGuard();
const dangerous = (t: Parameters<DangerousActionGuard["check"]>[0]) => guard.check(t).dangerous;

describe("dangerous-action guard", () => {
  it("blocks destructive and irreversible labels", () => {
    for (const label of [
      "Delete account",
      "Remove item",
      "Cancel subscription",
      "Unsubscribe",
      "Close my account",
      "Pay now",
      "Buy now",
      "Place order",
      "Submit order",
      "Complete purchase",
      "Transfer funds",
      "Log out",
      "Sign out",
      "Logout",
    ]) {
      expect(dangerous({ label }), label).toBe(true);
    }
  });

  it("allows ordinary navigation and look-alike words", () => {
    for (const label of ["About us", "PayPal info", "Display settings", "Products", "Cancel", "Add to wishlist", "Proceed to checkout", "Sign in"]) {
      expect(dangerous({ label }), label).toBe(false);
    }
  });

  it("checks hrefs and form actions as words", () => {
    expect(dangerous({ label: "Go", href: "/account/delete-user?id=3" })).toBe(true);
    expect(dangerous({ label: "", href: "https://shop.example/logout" })).toBe(true);
    expect(dangerous({ label: "Continue", formAction: "/orders/place-order" })).toBe(true);
    expect(dangerous({ label: "Continue", formAction: "/search" })).toBe(false);
  });

  it("supports extra terms, allowlist terms and per-element overrides", () => {
    const g = new DangerousActionGuard({ extraDeny: ["archive"], allow: ["remove filter"], allowedLocators: ['role=button[name="Delete draft"]'] });
    expect(g.check({ label: "Archive project" })).toEqual({ dangerous: true, matched: "custom:archive" });
    expect(g.check({ label: "Remove filter" })).toMatchObject({ dangerous: false, overridden: true });
    expect(g.check({ label: "Delete draft", locator: 'role=button[name="Delete draft"]' })).toMatchObject({ dangerous: false, overridden: true });
    expect(g.check({ label: "Delete draft", locator: "other" }).dangerous).toBe(true);
  });
});

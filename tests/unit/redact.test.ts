import { describe, expect, it } from "vitest";
import { REDACTED, isSensitiveKey, redactDeep, redactFormFields, redactHeaders, redactUrl } from "@/lib/safety/redact";

describe("redaction", () => {
  it("masks sensitive headers only", () => {
    expect(redactHeaders({ Cookie: "a=b", Authorization: "Bearer x", "content-type": "text/html" })).toEqual({
      Cookie: REDACTED,
      Authorization: REDACTED,
      "content-type": "text/html",
    });
  });

  it("matches whole key words, not substrings", () => {
    expect(isSensitiveKey("password")).toBe(true);
    expect(isSensitiveKey("api_key")).toBe(true);
    expect(isSensitiveKey("accessToken")).toBe(true);
    expect(isSensitiveKey("sessionId")).toBe(true);
    expect(isSensitiveKey("author")).toBe(false);
    expect(isSensitiveKey("authState")).toBe(false);
    expect(isSensitiveKey("passengers")).toBe(false);
  });

  it("masks secrets in URLs", () => {
    expect(redactUrl("https://u:p@x.com/a?token=abc&page=2")).toBe(
      `https://${encodeURIComponent(REDACTED)}:${encodeURIComponent(REDACTED)}@x.com/a?token=${encodeURIComponent(REDACTED)}&page=2`
    );
    expect(redactUrl("https://x.com/a?page=2")).toBe("https://x.com/a?page=2");
    expect(redactUrl("not a url")).toBe("not a url");
  });

  it("masks password fields in form data", () => {
    expect(redactFormFields({ email: "qa@example.com", pw: "hunter2" }, ["pw"])).toEqual({ email: "qa@example.com", pw: REDACTED });
  });

  it("redacts nested objects", () => {
    const out = redactDeep({ request: { headers: { cookie: "sid=1" }, url: "https://x.com/?api_key=k" }, label: "Sign in" }) as any;
    expect(out.request.headers.cookie).toBe(REDACTED);
    expect(out.request.url).toContain("api_key=%5BREDACTED%5D");
    expect(out.label).toBe("Sign in");
  });
});

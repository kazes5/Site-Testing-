// Secrets hygiene: anything that is written to events, graphs, logs or reports goes through
// these helpers so cookies, auth headers and password values never reach disk in clear text.

export const REDACTED = "[REDACTED]";

const SENSITIVE_HEADERS = new Set([
  "cookie",
  "set-cookie",
  "authorization",
  "proxy-authorization",
  "x-api-key",
  "x-auth-token",
  "x-csrf-token",
  "x-xsrf-token",
]);

// Matched against whole words of a key (camelCase / snake_case / kebab-case split), so
// "password" or "api_key" are redacted but "author" or "authState" are not.
const SENSITIVE_WORDS = new Set([
  "password",
  "passwd",
  "pwd",
  "pass",
  "secret",
  "token",
  "apikey",
  "authorization",
  "cookie",
  "cookies",
  "session",
  "sessionid",
  "sid",
  "credential",
  "credentials",
  "csrf",
  "xsrf",
  "signature",
  "sig",
  "otp",
  "cvv",
  "cvc",
]);

function keyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function isSensitiveKey(key: string): boolean {
  if (SENSITIVE_HEADERS.has(key.toLowerCase())) return true;
  const words = keyWords(key);
  if (words.some((w) => SENSITIVE_WORDS.has(w))) return true;
  // "api_key" / "access-token" style pairs
  for (let i = 0; i < words.length - 1; i++) {
    if (SENSITIVE_WORDS.has(words[i] + words[i + 1])) return true;
  }
  return false;
}

export function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) out[k] = isSensitiveKey(k) ? REDACTED : v;
  return out;
}

export function redactUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  let changed = false;
  if (u.username || u.password) {
    u.username = u.username ? REDACTED : "";
    u.password = u.password ? REDACTED : "";
    changed = true;
  }
  for (const key of Array.from(u.searchParams.keys())) {
    if (isSensitiveKey(key)) {
      u.searchParams.set(key, REDACTED);
      changed = true;
    }
  }
  return changed ? u.toString() : url;
}

/** Form data as submitted by the flow explorer: sensitive names and password-type fields are masked. */
export function redactFormFields(fields: Record<string, string>, passwordFieldNames: string[] = []): Record<string, string> {
  const pw = new Set(passwordFieldNames);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(fields)) out[k] = pw.has(k) || isSensitiveKey(k) ? REDACTED : v;
  return out;
}

/** Recursively masks values under sensitive keys and secrets embedded in URL strings. */
export function redactDeep(value: unknown, depth = 0): unknown {
  if (depth > 12) return value;
  if (typeof value === "string") {
    return /^https?:\/\//i.test(value) ? redactUrl(value) : value;
  }
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = isSensitiveKey(k) && (typeof v === "string" || typeof v === "number") ? REDACTED : redactDeep(v, depth + 1);
    }
    return out;
  }
  return value;
}

// Small text helpers shared by the report model: redaction of free text, URL paths, dates
// and plural wording. Everything that copies text from action results into the model goes
// through redactText so a secret that slipped into evidence never reaches report.json.
import { redactDeep, redactUrl, REDACTED } from "../../safety/redact";

const URL_RE = /https?:\/\/[^\s"'<>)\]]+/g;
const SECRET_HEADER_RE = /\b(cookie|set-cookie|authorization|proxy-authorization|x-api-key|x-auth-token|x-csrf-token|x-xsrf-token)(\s*[:=]\s*)[^\n]*/gi;
const SECRET_PAIR_RE = /\b(password|passwd|pwd|secret|token|api[_-]?key|session[_-]?id|sid)(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;&"']+)/gi;

/** Redacts URLs (credentials, sensitive query parameters), secret headers and key=value secrets in free text. */
export function redactText(text: string, max = 2000): string {
  return String(text)
    .replace(URL_RE, (u) => redactUrl(u))
    .replace(SECRET_HEADER_RE, (_m, name: string, sep: string) => `${name}${sep}${REDACTED}`)
    .replace(SECRET_PAIR_RE, (m, name: string, sep: string, value: string) => (value === REDACTED || value === `"${REDACTED}"` ? m : `${name}${sep}${REDACTED}`))
    .slice(0, max);
}

/** Only the URLs in the text are redacted (for locators such as "cookie:sid", which name but never hold a secret). */
export function redactUrls(text: string): string {
  return String(text).replace(URL_RE, (u) => redactUrl(u));
}

/** Evidence request (any shape) as one redacted line of text. */
export function requestText(request: unknown): string | undefined {
  if (request === undefined || request === null) return undefined;
  if (typeof request === "string") return redactText(request, 1000);
  try {
    return redactText(JSON.stringify(redactDeep(request)), 1000);
  } catch {
    return undefined;
  }
}

export function safeUrl(url: string | undefined | null): string | undefined {
  return url ? redactUrl(url) : undefined;
}

export function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  } catch {
    return url;
  }
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "1 December 2026" (UTC), independent of the server locale. */
export function formatDate(iso: string | undefined): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return "an unknown date";
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "a, b and c" */
export function listJoin(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Run-relative file paths only (no absolute paths, no "..") — the report never points outside the run folder. */
export function runRelative(file: string | undefined | null): string | null {
  if (!file || typeof file !== "string") return null;
  const f = file.replace(/\\/g, "/");
  if (f.startsWith("/") || /^[a-z]:/i.test(f) || f.split("/").includes("..")) return null;
  return f;
}

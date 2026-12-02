// Auth profile storage (PLAN.md §7): data/auth/<name>.json holds the Playwright storageState
// (cookies + localStorage), data/auth/<name>.meta.json the metadata the UI may see. Cookie
// values only ever leave this module as a storageState handed to a browser context.
import fs from "fs";
import path from "path";
import { dataDir } from "../runs/paths";
import { AUTH_PROFILE_NAME, AuthProfileMeta } from "./types";

export interface StoredCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number; // -1 = session cookie
  httpOnly: boolean;
  secure: boolean;
  sameSite: "Strict" | "Lax" | "None";
}

/** The shape Playwright's context.storageState() returns and newContext({ storageState }) accepts. */
export interface StorageState {
  cookies: StoredCookie[];
  origins: { origin: string; localStorage: { name: string; value: string }[] }[];
}

export class AuthProfileError extends Error {
  constructor(public readonly errors: string[]) {
    super(errors[0] ?? "Invalid auth profile");
    this.name = "AuthProfileError";
  }
}

export function authDir(): string {
  return path.join(dataDir(), "auth");
}

export function isValidProfileName(name: unknown): name is string {
  return typeof name === "string" && AUTH_PROFILE_NAME.test(name);
}

function assertName(name: unknown): asserts name is string {
  if (!isValidProfileName(name)) {
    throw new AuthProfileError(["name: use 1–40 lowercase letters, digits or dashes (starting with a letter or digit)"]);
  }
}

const stateFile = (name: string) => path.join(authDir(), `${name}.json`);
const metaFile = (name: string) => path.join(authDir(), `${name}.meta.json`);

// ---------- parsing / normalising imports ----------

function str(v: unknown): v is string {
  return typeof v === "string";
}

/**
 * Normalises one cookie from a storageState or a pasted cookies list. Accepts either
 * `domain` (+ optional `path`) or `url`, as Playwright's addCookies does.
 */
function normalizeCookie(raw: unknown, i: number, errors: string[]): StoredCookie | null {
  const at = `cookies[${i}]`;
  if (!raw || typeof raw !== "object") {
    errors.push(`${at}: must be an object with name, value and domain (or url)`);
    return null;
  }
  const c = raw as Record<string, unknown>;
  if (!str(c.name) || !c.name) errors.push(`${at}.name: required`);
  if (!str(c.value)) errors.push(`${at}.value: required (a string)`);
  let domain = str(c.domain) ? c.domain.trim() : "";
  let cpath = str(c.path) && c.path ? c.path : "/";
  let secure = typeof c.secure === "boolean" ? c.secure : false;
  if (!domain && str(c.url)) {
    try {
      const u = new URL(c.url);
      domain = u.hostname;
      if (!str(c.path)) cpath = "/";
      if (typeof c.secure !== "boolean") secure = u.protocol === "https:";
    } catch {
      errors.push(`${at}.url: not a valid URL`);
    }
  }
  if (!domain) errors.push(`${at}: needs a domain or a url`);
  if (!str(c.name) || !c.name || !str(c.value) || !domain) return null;
  const sameSiteRaw = str(c.sameSite) ? c.sameSite.toLowerCase() : "lax";
  const sameSite = sameSiteRaw === "strict" ? "Strict" : sameSiteRaw === "none" || sameSiteRaw === "no_restriction" ? "None" : "Lax";
  const expiresRaw = c.expires ?? c.expirationDate;
  return {
    name: c.name,
    value: c.value,
    domain,
    path: cpath,
    expires: typeof expiresRaw === "number" && Number.isFinite(expiresRaw) ? expiresRaw : -1,
    httpOnly: typeof c.httpOnly === "boolean" ? c.httpOnly : false,
    secure,
    sameSite,
  };
}

/** Validates an import body: a storageState object, or a cookies list. Throws AuthProfileError. */
export function parseImport(input: { storageState?: unknown; cookies?: unknown }): StorageState {
  const errors: string[] = [];
  let rawCookies: unknown[] = [];
  let origins: StorageState["origins"] = [];
  if (input.storageState !== undefined && input.storageState !== null) {
    const s = input.storageState as Record<string, unknown>;
    if (typeof s !== "object" || Array.isArray(s)) throw new AuthProfileError(["storageState: must be an object with cookies and origins"]);
    if (!Array.isArray(s.cookies)) errors.push("storageState.cookies: must be a list");
    else rawCookies = s.cookies;
    if (s.origins !== undefined) {
      if (!Array.isArray(s.origins)) errors.push("storageState.origins: must be a list");
      else {
        s.origins.forEach((o, i) => {
          const r = o as Record<string, unknown>;
          if (!r || !str(r.origin) || !Array.isArray(r.localStorage)) {
            errors.push(`storageState.origins[${i}]: needs origin and localStorage`);
            return;
          }
          const items = (r.localStorage as unknown[]).filter(
            (it): it is { name: string; value: string } => !!it && str((it as { name?: unknown }).name) && str((it as { value?: unknown }).value)
          );
          origins.push({ origin: r.origin, localStorage: items.map((it) => ({ name: it.name, value: it.value })) });
        });
      }
    }
  } else if (input.cookies !== undefined && input.cookies !== null) {
    if (!Array.isArray(input.cookies)) throw new AuthProfileError(["cookies: must be a list of { name, value, domain | url }"]);
    rawCookies = input.cookies;
  } else {
    throw new AuthProfileError(["Provide storageState (a Playwright storage state) or cookies (a list)"]);
  }
  const cookies = rawCookies.map((c, i) => normalizeCookie(c, i, errors)).filter((c): c is StoredCookie => !!c);
  if (!errors.length && cookies.length === 0 && origins.every((o) => o.localStorage.length === 0)) {
    errors.push("The session is empty: no cookies and no localStorage");
  }
  if (errors.length) throw new AuthProfileError(errors);
  origins = origins.filter((o) => o.localStorage.length > 0);
  return { cookies, origins };
}

/** Origins the session applies to (scheme guessed from the cookie's Secure flag). Never values. */
export function profileOrigins(state: StorageState): string[] {
  const out = new Set<string>();
  for (const c of state.cookies) out.add(`${c.secure ? "https" : "http"}://${c.domain.replace(/^\./, "")}`);
  for (const o of state.origins) {
    try {
      out.add(new URL(o.origin).origin);
    } catch {
      /* skip */
    }
  }
  return Array.from(out).sort();
}

// ---------- CRUD ----------

export function listProfiles(): AuthProfileMeta[] {
  const dir = authDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".meta.json"))
    .map((f) => readProfileMeta(f.slice(0, -".meta.json".length)))
    .filter((m): m is AuthProfileMeta => !!m)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function readProfileMeta(name: string): AuthProfileMeta | null {
  if (!isValidProfileName(name) || !fs.existsSync(metaFile(name))) return null;
  try {
    return JSON.parse(fs.readFileSync(metaFile(name), "utf-8")) as AuthProfileMeta;
  } catch {
    return null;
  }
}

/** The stored session, for browser contexts only (never return it from an API). */
export function readStorageState(name: string): StorageState | null {
  if (!isValidProfileName(name) || !fs.existsSync(stateFile(name))) return null;
  return JSON.parse(fs.readFileSync(stateFile(name), "utf-8")) as StorageState;
}

export function saveProfile(
  name: string,
  state: StorageState,
  source: AuthProfileMeta["source"],
  check?: AuthProfileMeta["check"]
): AuthProfileMeta {
  assertName(name);
  const meta: AuthProfileMeta = {
    name,
    createdAt: new Date().toISOString(),
    source,
    origins: profileOrigins(state),
    cookieCount: state.cookies.length,
    ...(check ? { check } : {}),
  };
  fs.mkdirSync(authDir(), { recursive: true });
  // The session file is written owner-only: it holds live cookies.
  fs.writeFileSync(stateFile(name), JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.writeFileSync(metaFile(name), JSON.stringify(meta, null, 2));
  return meta;
}

export function deleteProfile(name: string): boolean {
  if (!isValidProfileName(name)) return false;
  let found = false;
  for (const f of [stateFile(name), metaFile(name)]) {
    if (fs.existsSync(f)) {
      fs.rmSync(f);
      found = true;
    }
  }
  return found;
}

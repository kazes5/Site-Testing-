// Auth profiles (PLAN.md §7): a saved login session (Playwright storageState) that runs can
// use. Stored in data/auth/<name>.json (storageState) + data/auth/<name>.meta.json (this
// metadata). data/auth/ is gitignored; cookie values never leave the server.

export interface AuthProfileMeta {
  name: string; // [a-z0-9-]{1,40}
  createdAt: string;
  source: "recorded" | "imported";
  origins: string[]; // origins the session has cookies/localStorage for
  cookieCount: number;
  /** Optional check: a URL that only works when logged in, and how to tell (redirect to login = expired). */
  check?: { url: string; loggedOutUrlContains?: string };
}

export const AUTH_PROFILE_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

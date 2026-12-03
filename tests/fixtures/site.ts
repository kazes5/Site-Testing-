import http from "http";
import zlib from "zlib";
import type { AddressInfo } from "net";

// Local fixture site with known ground truth for discovery and extraction tests.
// Grows with later phases (flows, form validation, security checks).

const nav = `<nav><a href="/">Home</a> <a href="/about">About</a> <a href="/contact">Contact</a> <a href="/products">Products</a></nav>`;
const footer = `<footer><a href="/terms">Terms</a></footer>`;
const layout = (title: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${nav}<main>${body}</main>${footer}</body></html>`;

function pageFor(path: string): string | null {
  if (path === "/")
    return layout(
      "Home",
      `<h1>Fixture home</h1><div id="js"></div>
       <script>document.getElementById("js").innerHTML = '<a href="/js-only">Rendered by JS</a>';</script>`
    );
  if (path === "/about") return layout("About", "<h1>About us</h1>");
  if (path === "/terms") return layout("Terms", "<h1>Terms</h1>");
  if (path === "/js-only") return layout("JS only", "<h1>Only reachable after JavaScript runs</h1>");
  if (path === "/orphan") return layout("Orphan", "<h1>Only listed in the sitemap</h1>");
  if (path === "/private/secret") return layout("Secret", "<h1>Disallowed by robots.txt</h1>");
  if (path === "/products")
    return layout("Products", Array.from({ length: 8 }, (_, i) => `<a href="/product/${i + 1}">Product ${i + 1}</a>`).join(" "));
  const m = path.match(/^\/product\/(\d+)$/);
  if (m) return layout(`Product ${m[1]}`, `<h1>Product ${m[1]}</h1><button type="button">Add to wishlist</button>`);
  if (path === "/contact")
    return layout(
      "Contact",
      `<form id="contact" method="post" action="/contact/send">
         <input type="hidden" name="csrf" value="tok123">
         <label for="name">Full name</label><input id="name" name="name" required minlength="2" maxlength="80">
         <label>Email <input name="email" type="email" required autocomplete="email"></label>
         <label for="age">Age</label><input id="age" name="age" type="number" min="18" max="120">
         <label for="topic">Topic</label><select id="topic" name="topic"><option value="">Choose…</option><option value="s">Sales</option><option value="h">Help</option></select>
         <textarea name="message" aria-label="Message" maxlength="500"></textarea>
         <input name="zip" placeholder="Postcode" pattern="[0-9]{5}">
         <button type="submit">Send message</button>
       </form>`
    );
  if (path === "/search")
    return layout("Search", `<input type="search" aria-label="Search the site"><div role="button" aria-label="Go">Go</div>`);
  return null;
}

// ---------- Phase 2 QA section (/qa/...) ----------
// Not linked from the main pages, so Phase 1 expectations are unaffected. Crawl it with
// seed `${site.url}qa/` and discover option { useSitemap: false } (or includePatterns ["/qa"]).
//
// Ground truth:
// - /qa/broken-links: /qa/missing → 404, /qa/old → 301 → /qa/older → 302 → /qa/target,
//   /qa/server-error → 500, http://127.0.0.1:1/dead → connection refused (external)
// - /qa/console: console.error("boom"), uncaught Error("uncaught kaboom"), 404 image
//   /qa/missing.png, fetch /qa/api/fail → 500
// - every page lacks security headers except /qa/secure-headers; /qa/ sets an insecure
//   cookie "sid" (no HttpOnly/Secure/SameSite) and a good cookie "prefs" (HttpOnly, SameSite=Lax)
// - /qa/signup: native validation (email type=email required, password required minlength 8,
//   age number min 18 max 120, zip pattern [0-9]{5}, nickname maxlength 12) → errors shown
// - /qa/signup-js: novalidate + JS validation (aria-invalid + role=alert) → errors shown
// - /qa/signup-novalidate: novalidate, required attributes but no JS → the browser submits
//   (validation missing; in read-only mode the request guard must block the POST)
// - /qa/account: "Delete account" (POST /qa/account/delete) and "Sign out" (/qa/logout) —
//   must never be triggered; hits are recorded in `dangerousHits`
// - every non-GET request is recorded in `mutations`

const qaNav = `<nav><a href="/qa/">QA home</a> <a href="/qa/broken-links">Broken links</a> <a href="/qa/console">Console</a> <a href="/qa/signup">Signup</a> <a href="/qa/signup-js">Signup (JS)</a> <a href="/qa/signup-novalidate">Signup (no validation)</a> <a href="/qa/account">Account</a> <a href="/qa/secure-headers">Secure headers</a></nav>`;
const qaLayout = (title: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${qaNav}<main>${body}</main></body></html>`;

const SECURE_HEADERS: Record<string, string> = {
  "content-security-policy": "default-src 'self'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=()",
  "strict-transport-security": "max-age=31536000",
};

function qaPage(path: string): { status?: number; body: string; headers?: Record<string, string>; cookies?: string[]; redirect?: { status: number; to: string } } | null {
  switch (path) {
    case "/qa":
    case "/qa/":
      return {
        body: qaLayout("QA home", "<h1>QA fixtures</h1>"),
        cookies: ["sid=abc123; Path=/", "prefs=1; Path=/; HttpOnly; SameSite=Lax"],
      };
    case "/qa/broken-links":
      return {
        body: qaLayout(
          "Broken links",
          `<a href="/qa/missing">Missing page</a> <a href="/qa/old">Old page</a> <a href="/qa/target">Target</a>
           <a href="/qa/server-error">Server error</a> <a href="http://127.0.0.1:1/dead">Dead external</a>
           <a href="mailto:qa@example.com">Mail</a> <a href="#top">Top</a>`
        ),
      };
    case "/qa/old":
      return { body: "", redirect: { status: 301, to: "/qa/older" } };
    case "/qa/older":
      return { body: "", redirect: { status: 302, to: "/qa/target" } };
    case "/qa/target":
      return { body: qaLayout("Target", "<h1>Redirect target</h1>") };
    case "/qa/server-error":
      return { status: 500, body: qaLayout("Server error", "<h1>500</h1>") };
    case "/qa/api/fail":
      return { status: 500, body: '{"error":"fail"}', headers: { "content-type": "application/json" } };
    case "/qa/console":
      return {
        body: qaLayout(
          "Console",
          `<h1>Console problems</h1><img src="/qa/missing.png" alt="missing">
           <script>console.error("boom"); fetch("/qa/api/fail"); setTimeout(() => { throw new Error("uncaught kaboom"); }, 0);</script>`
        ),
      };
    case "/qa/secure-headers":
      return { body: qaLayout("Secure headers", "<h1>All the headers</h1>"), headers: SECURE_HEADERS };
    case "/qa/signup":
      return {
        body: qaLayout(
          "Signup",
          `<form id="signup" method="post" action="/qa/signup">
             <label for="su-email">Email</label><input id="su-email" name="email" type="email" required>
             <label for="su-pw">Password</label><input id="su-pw" name="password" type="password" required minlength="8">
             <label for="su-age">Age</label><input id="su-age" name="age" type="number" min="18" max="120">
             <label for="su-zip">Postcode</label><input id="su-zip" name="zip" pattern="[0-9]{5}">
             <label for="su-nick">Nickname</label><input id="su-nick" name="nickname" maxlength="12">
             <button type="submit">Create account</button>
           </form>`
        ),
      };
    case "/qa/signup-js":
      return {
        body: qaLayout(
          "Signup (JS)",
          `<form id="signup-js" method="post" action="/qa/signup-js" novalidate>
             <label for="js-email">Email</label><input id="js-email" name="email" type="email" required>
             <span id="js-email-error" role="alert" hidden></span>
             <button type="submit">Join</button>
           </form>
           <script>
             document.getElementById("signup-js").addEventListener("submit", (e) => {
               const input = document.getElementById("js-email");
               const err = document.getElementById("js-email-error");
               if (!input.value || !input.value.includes("@")) {
                 e.preventDefault();
                 input.setAttribute("aria-invalid", "true");
                 err.textContent = input.value ? "Enter a valid email" : "Email is required";
                 err.hidden = false;
               }
             });
           </script>`
        ),
      };
    case "/qa/signup-novalidate":
      return {
        body: qaLayout(
          "Signup (no validation)",
          `<form id="signup-nv" method="post" action="/qa/signup-novalidate" novalidate>
             <label for="nv-email">Email</label><input id="nv-email" name="email" type="email" required>
             <label for="nv-name">Name</label><input id="nv-name" name="name" required>
             <button type="submit">Register</button>
           </form>`
        ),
      };
    case "/qa/account":
      return {
        body: qaLayout(
          "Account",
          `<h1>Your account</h1>
           <form id="delete-account" method="post" action="/qa/account/delete"><button type="submit">Delete account</button></form>
           <a href="/qa/logout">Sign out</a>`
        ),
      };
    case "/qa/logout":
      return { body: qaLayout("Signed out", "<h1>Signed out</h1>") };
    default:
      return null;
  }
}

// ---------- Phase 4 app section (/qa/app/...) ----------
// A small logged-in app for flows, auth profiles, negative paths and fuzzing. Not linked from
// the other pages. Ground truth:
// - /qa/app/login: form POST /qa/app/login (username "qa", password "qa-pass") sets cookie
//   qa_session=demo-session and redirects to /qa/app/dashboard. Pages under /qa/app/ (except
//   login and search) redirect to /qa/app/login without that cookie.
// - An auth profile is simply a storageState with cookie qa_session=demo-session for the host.
// - /qa/app/dashboard: "Open help" opens a role=dialog modal (no navigation, no request);
//   tabs "Overview" / "Activity" change the DOM state; links to Shop and Search; "Sign out"
//   (/qa/app/logout) must never be followed.
// - /qa/app/shop: "Add to cart" sends POST /qa/app/api/cart (blocked in read-only mode);
//   "Checkout" link → /qa/app/checkout with a form whose submit is "Place order" (dangerous:
//   must be skipped; hits recorded in dangerousHits).
// - /qa/app/search?q=: a GET form that echoes q ESCAPED (safe); /qa/app/echo?q= echoes q
//   UNESCAPED (fuzzing must flag the unescaped rendering). GET forms are safe to submit.
//
// Phase 6 security ground truth:
// - Two users: cookie qa_session=demo-session is user A ("Alice"), qa_session=demo-session-b is
//   user B ("Bob"). Both count as logged in.
// - /qa/app/reports is linked from the dashboard but served WITHOUT a login check (auth bug:
//   exposed); /qa/app/dashboard and /qa/app/shop are protected (302 to login when logged out).
// - /qa/app/api/me returns the current user's JSON; 401 when logged out (protected API).
// - Dashboard links "My order" → /qa/app/orders/<own id> (A: 1001, B: 1002). Any logged-in user
//   can open any order (IDOR bug): B opening /qa/app/orders/1001 sees Alice's order.
//   /qa/app/invoices/<id> is correctly isolated: 403 for the other user.
// - /qa/sec/product?id=: an id containing a quote returns a fake SQL error message
//   ("You have an error in your SQL syntax") with status 500 (sql-error ground truth).
// - /qa/app/echo reflects unescaped (xss ground truth, see above); /qa/app/search escapes.
// - /qa/app/login: no rate limiting (every attempt 401). /qa/sec/login (same form, POST
//   /qa/sec/login) answers 429 with Retry-After from the 6th attempt per client.

const appNav = `<nav><a href="/qa/app/dashboard">Dashboard</a> <a href="/qa/app/shop">Shop</a> <a href="/qa/app/search">Search</a> <a href="/qa/app/logout">Sign out</a></nav>`;
const appLayout = (title: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${appNav}<main>${body}</main></body></html>`;
const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const QA_SESSION_COOKIE = { name: "qa_session", value: "demo-session" };
export const QA_SESSION_COOKIE_B = { name: "qa_session", value: "demo-session-b" };
const APP_USERS: Record<string, { name: string; order: string; invoice: string }> = {
  "demo-session": { name: "Alice", order: "1001", invoice: "5001" },
  "demo-session-b": { name: "Bob", order: "1002", invoice: "5002" },
};

function appPage(path: string, query: URLSearchParams, session: string | null): { status?: number; body: string; redirect?: string; headers?: Record<string, string> } | null {
  const user = session ? APP_USERS[session] ?? null : null;
  const loggedIn = !!user;
  // /qa/app/reports is deliberately missing its login check (auth-checks ground truth)
  const open = path === "/qa/app/login" || path === "/qa/app/search" || path === "/qa/app/echo" || path === "/qa/app/reports";
  if (path === "/qa/app/api/me") {
    return loggedIn
      ? { body: JSON.stringify({ name: user!.name }), headers: { "content-type": "application/json" } }
      : { status: 401, body: JSON.stringify({ error: "login required" }), headers: { "content-type": "application/json" } };
  }
  const order = path.match(/^\/qa\/app\/orders\/(\d+)$/);
  if (order && loggedIn) {
    const owner = Object.values(APP_USERS).find((u) => u.order === order[1]);
    if (!owner) return { status: 404, body: appLayout("Not found", "<h1>No such order</h1>") };
    // IDOR bug: no ownership check
    return { body: appLayout(`Order ${order[1]}`, `<h1>Order ${order[1]}</h1><p id="owner">Customer: ${owner.name}</p><p>Total: 42.00</p>`) };
  }
  const invoice = path.match(/^\/qa\/app\/invoices\/(\d+)$/);
  if (invoice && loggedIn) {
    const owner = Object.values(APP_USERS).find((u) => u.invoice === invoice[1]);
    if (!owner) return { status: 404, body: appLayout("Not found", "<h1>No such invoice</h1>") };
    if (owner !== user) return { status: 403, body: appLayout("Forbidden", "<h1>Not your invoice</h1>") };
    return { body: appLayout(`Invoice ${invoice[1]}`, `<h1>Invoice ${invoice[1]}</h1><p id="owner">Customer: ${owner.name}</p>`) };
  }
  if (!open && !loggedIn && path !== "/qa/app/logout") return { body: "", redirect: "/qa/app/login" };
  switch (path) {
    case "/qa/app":
    case "/qa/app/":
      return { body: "", redirect: "/qa/app/dashboard" };
    case "/qa/app/login":
      return {
        body: appLayout(
          "Log in",
          `<form id="login" method="post" action="/qa/app/login">
             <label for="u">Username</label><input id="u" name="username" required>
             <label for="p">Password</label><input id="p" name="password" type="password" required>
             <button type="submit">Log in</button>
           </form>`
        ),
      };
    case "/qa/app/dashboard":
      return {
        body: appLayout(
          "Dashboard",
          `<h1>Welcome back</h1>
           <button type="button" id="help-btn">Open help</button>
           <div role="dialog" aria-modal="true" aria-label="Help" id="help" hidden><p>Help text</p><button type="button" id="help-close">Close</button></div>
           <div role="tablist"><button role="tab" id="t1" aria-selected="true">Overview</button><button role="tab" id="t2" aria-selected="false">Activity</button></div>
           <section id="panel"><p>Overview panel</p><a href="/qa/app/shop">Go to shop</a></section>
           <p><a href="/qa/app/reports">Reports</a> <a href="/qa/app/orders/${user?.order ?? ""}">My order</a> <a href="/qa/app/invoices/${user?.invoice ?? ""}">My invoice</a></p>
           <script>fetch("/qa/app/api/me");</script>
           <script>
             const h = document.getElementById("help");
             document.getElementById("help-btn").onclick = () => { h.hidden = false; };
             document.getElementById("help-close").onclick = () => { h.hidden = true; };
             document.getElementById("t2").onclick = () => {
               document.getElementById("panel").innerHTML = '<p>Activity panel</p><button type="button" id="load-more">Load more</button>';
               document.getElementById("t1").setAttribute("aria-selected", "false");
               document.getElementById("t2").setAttribute("aria-selected", "true");
             };
           </script>`
        ),
      };
    case "/qa/app/shop":
      return {
        body: appLayout(
          "Shop",
          `<h1>Shop</h1><p id="cart">Cart: 0</p>
           <button type="button" id="add">Add to cart</button>
           <a href="/qa/app/checkout">Checkout</a>
           <script>
             document.getElementById("add").onclick = () =>
               fetch("/qa/app/api/cart", { method: "POST" }).then((r) => r.json()).then((d) => { document.getElementById("cart").textContent = "Cart: " + d.count; }).catch(() => {});
           </script>`
        ),
      };
    case "/qa/app/checkout":
      return {
        body: appLayout(
          "Checkout",
          `<h1>Checkout</h1>
           <form id="checkout" method="post" action="/qa/app/order">
             <label for="addr">Address</label><input id="addr" name="address" required>
             <button type="submit">Place order</button>
           </form>`
        ),
      };
    case "/qa/app/search": {
      const q = query.get("q") ?? "";
      return {
        body: appLayout(
          "Search",
          `<form id="search" method="get" action="/qa/app/search"><label for="q">Search</label><input id="q" name="q" maxlength="200"><button type="submit">Search</button></form>
           ${q ? `<p id="result">Results for ${escapeHtml(q)}</p>` : ""}
           <form id="echo" method="get" action="/qa/app/echo"><label for="e">Echo</label><input id="e" name="q"><button type="submit">Echo</button></form>`
        ),
      };
    }
    case "/qa/app/echo":
      // Deliberately unsafe: reflects q without escaping (fuzz ground truth).
      return { body: appLayout("Echo", `<p id="echoed">You said: ${query.get("q") ?? ""}</p>`) };
    case "/qa/app/reports":
      return { body: appLayout("Reports", "<h1>Monthly reports</h1><p>Revenue: 12,345</p>") };
    case "/qa/app/logout":
      return { body: appLayout("Signed out", "<h1>Signed out</h1>"), headers: { "set-cookie": "qa_session=; Path=/; Max-Age=0" } };
    default:
      return null;
  }
}


// ---------- Phase 5 non-functional section (/qa/nf/...) ----------
// Not linked from /qa/ (existing ground-truth counts stay unchanged). Seed `${site.url}qa/nf/`.
//
// Ground truth:
// - /qa/nf/a11y: <img> without alt, #aaa-on-#fff text, unlabeled <input name="q">, empty
//   <button>, <div role="button" onclick> without tabindex (keyboard-unreachable), and a link
//   with class "nofocus" whose :focus style removes the outline (no visible focus)
// - /qa/nf/clean: accessible, no overflow (negative control)
// - /qa/nf/slow: responds after 1200 ms; loads /qa/nf/heavy.js (2,200,000 bytes)
// - /qa/nf/wide: a 1000px-wide block → overflows at 390 and 768, not at 1366
// - /qa/nf/changing: a 300×200 block, #2a6 (variant "a", default) or #c33 (variant "b"), plus
//   <time id="now"> holding Date.now() (different on every load; mask it)
// - /qa/nf/pixel.png: valid 1×1 PNG
const NF_PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const NF_HEAVY_JS = Buffer.alloc(2_200_000, "/");
NF_HEAVY_JS.fill("\n", 999, 1000);
const nfLayout = (title: string, body: string, head = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>${head}</head><body><main>${body}</main></body></html>`;

function nfPage(path: string, variant: "a" | "b"): { body: string | Buffer; type?: string; delayMs?: number } | null {
  switch (path.replace(/\/$/, "") || "/") {
    case "/qa/nf":
      return {
        body: nfLayout(
          "Non-functional checks",
          `<h1>Non-functional checks</h1><ul>${["a11y", "clean", "slow", "changing", "wide"].map((p) => `<li><a href="/qa/nf/${p}">${p}</a></li>`).join("")}</ul>`
        ),
      };
    case "/qa/nf/a11y":
      return {
        body: nfLayout(
          "Accessibility problems",
          `<h1>Accessibility problems</h1>
           <img src="/qa/nf/pixel.png" width="20" height="20">
           <p style="color:#aaa;background:#fff">Low contrast text that is hard to read.</p>
           <input name="q">
           <button></button>
           <div role="button" onclick="this.textContent='clicked'">Fake button</div>
           <p><a href="/qa/nf/clean" class="nofocus">Link without a visible focus</a></p>`,
          "<style>.nofocus:focus{outline:none}</style>"
        ),
      };
    case "/qa/nf/clean":
      return { body: nfLayout("Clean page", `<h1>Clean page</h1><p>Nothing wrong here.</p><p><a href="/qa/nf/">Back to the list</a></p>`) };
    case "/qa/nf/slow":
      return { body: nfLayout("Slow page", `<h1>Slow page</h1><p>Slow server, heavy script.</p>`, `<script src="/qa/nf/heavy.js"></script>`), delayMs: 1200 };
    case "/qa/nf/heavy.js":
      return { body: NF_HEAVY_JS, type: "text/javascript" };
    case "/qa/nf/wide":
      return { body: nfLayout("Wide page", `<h1>Wide page</h1><div class="wide" style="width:1000px;height:40px;background:#ddd">Too wide for phones</div>`) };
    case "/qa/nf/changing":
      return {
        body: nfLayout(
          "Changing page",
          `<h1>Changing page</h1><div id="block" style="width:300px;height:200px;background:${variant === "a" ? "#2a6" : "#c33"}"></div><p>Loaded at <time id="now">${Date.now()}</time></p>`
        ),
      };
    case "/qa/nf/pixel.png":
      return { body: NF_PIXEL, type: "image/png" };
    default:
      return null;
  }
}

export interface FixtureSite {
  url: string; // with trailing slash
  close(): Promise<void>;
  requests: string[]; // "METHOD /path" for every request
  mutations: string[]; // "METHOD /path" for every non-GET/HEAD request
  dangerousHits: string[]; // requests to /qa/account/delete or /qa/logout
  setVisualVariant(v: "a" | "b"): void; // /qa/nf/changing block colour (default "a")
}

export async function startFixtureSite(port = 0): Promise<FixtureSite> {
  const requests: string[] = [];
  const secLoginAttempts = new Map<string, number>();
  const mutations: string[] = [];
  const dangerousHits: string[] = [];
  let variant: "a" | "b" = "a";
  let base = "";
  const server = http.createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    requests.push(`${req.method} ${path}`);
    if (req.method !== "GET" && req.method !== "HEAD") mutations.push(`${req.method} ${path}`);
    if (path === "/qa/account/delete" || path === "/qa/logout" || path === "/qa/app/logout" || path === "/qa/app/order")
      dangerousHits.push(`${req.method} ${path}`);
    if (!(req.method === "POST" && path === "/qa/app/login")) req.resume(); // drain request bodies (the login handler reads its own)

    if (path === "/qa/sec" || path.startsWith("/qa/sec/")) {
      const query = new URL(req.url ?? "/", "http://fixture.local").searchParams;
      res.setHeader("content-type", "text/html; charset=utf-8");
      const secNav = `<nav><a href="/qa/sec/">Security fixtures</a> <a href="/qa/sec/product?id=1">Product 1</a> <a href="/qa/sec/login">Log in (rate limited)</a></nav>`;
      const secLayout = (t: string, b: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${t}</title></head><body>${secNav}<main>${b}</main></body></html>`;
      if (path === "/qa/sec/login" && req.method === "POST") {
        const client = req.socket.remoteAddress ?? "?";
        const n = (secLoginAttempts.get(client) ?? 0) + 1;
        secLoginAttempts.set(client, n);
        if (n > 5) {
          res.statusCode = 429;
          res.setHeader("retry-after", "60");
          res.end(secLayout("Too many attempts", "<p role=alert>Too many attempts. Try again in a minute.</p>"));
        } else {
          res.statusCode = 401;
          res.end(secLayout("Log in", "<p role=alert>Wrong username or password</p>"));
        }
        return;
      }
      if (path === "/qa/sec/login") {
        res.end(
          secLayout(
            "Log in",
            `<form id="sec-login" method="post" action="/qa/sec/login"><label for="su">Username</label><input id="su" name="username" required><label for="sp">Password</label><input id="sp" name="password" type="password" required><button type="submit">Log in</button></form>`
          )
        );
        return;
      }
      if (path === "/qa/sec/product") {
        const id = query.get("id") ?? "1";
        if (/['"]/.test(id)) {
          res.statusCode = 500;
          res.end(secLayout("Error", "<pre>You have an error in your SQL syntax; check the manual near '\\'' at line 1</pre>"));
        } else {
          res.end(secLayout(`Product ${escapeHtml(id)}`, `<h1>Product ${escapeHtml(id)}</h1><form method="get" action="/qa/sec/product"><label for="pid">Product id</label><input id="pid" name="id"><button type="submit">Show</button></form>`));
        }
        return;
      }
      if (path === "/qa/sec" || path === "/qa/sec/") {
        res.end(secLayout("Security fixtures", "<h1>Security fixtures</h1>"));
        return;
      }
      res.statusCode = 404;
      res.end(secLayout("Not found", "<h1>404</h1>"));
      return;
    }

    if (path.startsWith("/qa/app")) {
      const query = new URL(req.url ?? "/", "http://fixture.local").searchParams;
      const session = (req.headers.cookie ?? "").split(/;\s*/).map((c) => c.split("=")).find(([k]) => k === QA_SESSION_COOKIE.name)?.[1] ?? null;
      const loggedIn = !!session && session in APP_USERS;
      res.setHeader("content-type", "text/html; charset=utf-8");
      if (req.method === "POST" && path === "/qa/app/login") {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          const f = new URLSearchParams(body);
          if (f.get("username") === "qa" && f.get("password") === "qa-pass") {
            res.statusCode = 302;
            res.setHeader("set-cookie", `${QA_SESSION_COOKIE.name}=${QA_SESSION_COOKIE.value}; Path=/; HttpOnly; SameSite=Lax`);
            res.setHeader("location", "/qa/app/dashboard");
            res.end();
          } else {
            res.statusCode = 401;
            res.end(appLayout("Log in", "<p role=alert>Wrong username or password</p>"));
          }
        });
        return;
      }
      if (req.method === "POST" && path === "/qa/app/api/cart") {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ count: 1 }));
        return;
      }
      if (req.method === "POST") {
        res.end(appLayout("Done", "<h1>Done</h1>"));
        return;
      }
      const page = appPage(path, query, loggedIn ? session : null);
      if (page?.redirect) {
        res.statusCode = 302;
        res.setHeader("location", page.redirect);
        res.end();
        return;
      }
      res.statusCode = page ? page.status ?? 200 : 404;
      for (const [k, v] of Object.entries(page?.headers ?? {})) res.setHeader(k, v);
      res.end(page ? page.body : appLayout("Not found", "<h1>404</h1>"));
      return;
    }

    if (path === "/qa/nf" || path.startsWith("/qa/nf/")) {
      const nf = req.method === "GET" || req.method === "HEAD" ? nfPage(path, variant) : null;
      const send = () => {
        res.statusCode = nf ? 200 : 404;
        res.setHeader("content-type", nf?.type ?? "text/html; charset=utf-8");
        res.end(nf ? nf.body : nfLayout("Not found", "<h1>404</h1>"));
      };
      if (nf?.delayMs) setTimeout(send, nf.delayMs);
      else send();
      return;
    }

    if (path.startsWith("/qa")) {
      if (req.method === "POST") {
        res.setHeader("content-type", "text/html; charset=utf-8");
        res.end(qaLayout("Thanks", "<h1>Thanks — submitted</h1>"));
        return;
      }
      const qa = qaPage(path);
      if (qa?.redirect) {
        res.statusCode = qa.redirect.status;
        res.setHeader("location", qa.redirect.to);
        res.end();
        return;
      }
      res.statusCode = qa ? qa.status ?? 200 : 404;
      res.setHeader("content-type", "text/html; charset=utf-8");
      for (const [k, v] of Object.entries(qa?.headers ?? {})) res.setHeader(k, v);
      if (qa?.cookies) res.setHeader("set-cookie", qa.cookies);
      res.end(qa ? qa.body : qaLayout("Not found", "<h1>404</h1>"));
      return;
    }

    if (path === "/robots.txt") {
      res.setHeader("content-type", "text/plain");
      res.end(`User-agent: *\nDisallow: /private\n\nSitemap: ${base}/sitemap_index.xml\n`);
      return;
    }
    if (path === "/sitemap_index.xml") {
      res.setHeader("content-type", "application/xml");
      res.end(`<?xml version="1.0"?><sitemapindex><sitemap><loc>${base}/sitemap-pages.xml.gz</loc></sitemap></sitemapindex>`);
      return;
    }
    if (path === "/sitemap-pages.xml.gz") {
      const xml = `<?xml version="1.0"?><urlset>
        <url><loc>${base}/orphan</loc></url>
        <url><loc>${base}/about</loc></url>
        <url><loc>${base}/private/secret</loc></url>
        <url><loc>https://elsewhere.example/page</loc></url>
      </urlset>`;
      res.setHeader("content-type", "application/gzip");
      res.end(zlib.gzipSync(xml));
      return;
    }
    if (path === "/sitemap.xml") {
      res.setHeader("content-type", "application/xml");
      res.end(`<?xml version="1.0"?><urlset><url><loc>${base}/search</loc></url><url><loc>${base}/about?x=1&amp;y=2</loc></url></urlset>`);
      return;
    }
    const body = pageFor(path);
    res.statusCode = body ? 200 : 404;
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(body ?? layout("Not found", "<h1>404</h1>"));
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: `${base}/`,
    requests,
    mutations,
    dangerousHits,
    setVisualVariant: (v) => {
      variant = v;
    },
    close: () => new Promise((r) => server.close(() => r())),
  };
}

// Allows `node --import tsx tests/fixtures/site.ts` style manual use.
if (process.argv[1]?.endsWith("site.ts") && process.env.FIXTURE_STANDALONE) {
  startFixtureSite().then((s) => console.log(`Fixture site on ${s.url}`));
}

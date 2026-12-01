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

export interface FixtureSite {
  url: string; // with trailing slash
  close(): Promise<void>;
  requests: string[]; // "METHOD /path" for every request
  mutations: string[]; // "METHOD /path" for every non-GET/HEAD request
  dangerousHits: string[]; // requests to /qa/account/delete or /qa/logout
}

export async function startFixtureSite(): Promise<FixtureSite> {
  const requests: string[] = [];
  const mutations: string[] = [];
  const dangerousHits: string[] = [];
  let base = "";
  const server = http.createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    requests.push(`${req.method} ${path}`);
    if (req.method !== "GET" && req.method !== "HEAD") mutations.push(`${req.method} ${path}`);
    if (path === "/qa/account/delete" || path === "/qa/logout") dangerousHits.push(`${req.method} ${path}`);
    req.resume(); // drain request bodies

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
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: `${base}/`,
    requests,
    mutations,
    dangerousHits,
    close: () => new Promise((r) => server.close(() => r())),
  };
}

// Allows `node --import tsx tests/fixtures/site.ts` style manual use.
if (process.argv[1]?.endsWith("site.ts") && process.env.FIXTURE_STANDALONE) {
  startFixtureSite().then((s) => console.log(`Fixture site on ${s.url}`));
}

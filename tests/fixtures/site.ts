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

export interface FixtureSite {
  url: string; // with trailing slash
  close(): Promise<void>;
  requests: string[];
}

export async function startFixtureSite(): Promise<FixtureSite> {
  const requests: string[] = [];
  let base = "";
  const server = http.createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    requests.push(`${req.method} ${path}`);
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
  return { url: `${base}/`, requests, close: () => new Promise((r) => server.close(() => r())) };
}

// Allows `node --import tsx tests/fixtures/site.ts` style manual use.
if (process.argv[1]?.endsWith("site.ts") && process.env.FIXTURE_STANDALONE) {
  startFixtureSite().then((s) => console.log(`Fixture site on ${s.url}`));
}

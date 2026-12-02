// Starts the built-in test site (the one the automated tests use) so you can try Site
// Explorer by hand:  npm run fixture   (port 4400; override with --port 4500)
import { startFixtureSite } from "../tests/fixtures/site";

const i = process.argv.indexOf("--port");
const port = i > 0 ? Number(process.argv[i + 1]) : 4400;

startFixtureSite(port).then((site) => {
  const u = site.url;
  console.log(`Test site running on ${u}  (Ctrl+C to stop)\n`);
  console.log("Start URLs to paste into New run:");
  console.log(`  ${u}           main pages: sitemap, robots.txt, a contact form, product pages`);
  console.log(`  ${u}qa/        known problems: broken links, redirects, console errors, missing headers, signup forms`);
  console.log(`  ${u}qa/app/dashboard   logged-in app: needs a login session (cookie qa_session=demo-session)`);
  console.log("\nIt records requests that would change data or hit 'Sign out' / 'Delete account' / 'Place order';");
  console.log("on a normal (read-only) run, nothing should show up below.\n");
  setInterval(() => {
    if (site.mutations.length || site.dangerousHits.length) {
      console.log(`! data-changing requests: ${JSON.stringify(site.mutations)}  dangerous: ${JSON.stringify(site.dangerousHits)}`);
      site.mutations.length = 0;
      site.dangerousHits.length = 0;
    }
  }, 2000);
});

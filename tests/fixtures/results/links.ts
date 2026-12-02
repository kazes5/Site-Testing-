import type { LinkCheck, LinksData } from "../../../src/lib/actions/results";
import type { ActionResultResponse as ActionResult } from "../../../src/lib/actions/results";
import { SAMPLE_PAGES, finding, result, u } from "./common";

const ALL_PAGES = Object.keys(SAMPLE_PAGES).filter((id) => id !== "qa-missing" && id !== "qa-server-error");

const nav = (path: string): LinkCheck => ({
  url: u(path),
  external: false,
  status: 200,
  redirectChain: [],
  finalUrl: u(path),
  foundOn: ALL_PAGES,
  ok: true,
  checkedWith: "crawl",
});

const links: LinkCheck[] = [
  nav("/qa/"),
  nav("/qa/broken-links"),
  nav("/qa/console"),
  nav("/qa/signup"),
  nav("/qa/signup-js"),
  nav("/qa/signup-novalidate"),
  nav("/qa/account"),
  nav("/qa/secure-headers"),
  {
    url: u("/qa/missing"),
    external: false,
    status: 404,
    redirectChain: [],
    finalUrl: u("/qa/missing"),
    foundOn: ["qa-broken-links"],
    ok: false,
    checkedWith: "crawl",
  },
  {
    url: u("/qa/server-error"),
    external: false,
    status: 500,
    redirectChain: [],
    finalUrl: u("/qa/server-error"),
    foundOn: ["qa-broken-links"],
    ok: false,
    checkedWith: "crawl",
  },
  {
    url: u("/qa/old"),
    external: false,
    status: 200,
    redirectChain: [u("/qa/old"), u("/qa/older")],
    finalUrl: u("/qa/target"),
    foundOn: ["qa-broken-links"],
    ok: true,
    checkedWith: "GET",
  },
  nav("/qa/target"),
  {
    url: "http://127.0.0.1:1/dead",
    external: true,
    status: null,
    error: "connect ECONNREFUSED 127.0.0.1:1",
    redirectChain: [],
    finalUrl: null,
    foundOn: ["qa-broken-links"],
    ok: false,
    checkedWith: "GET",
  },
  {
    url: "http://example.com/docs",
    external: true,
    status: 200,
    redirectChain: ["http://example.com/docs"],
    finalUrl: "https://example.com/docs/",
    foundOn: ["qa", "qa-account"],
    ok: true,
    checkedWith: "HEAD",
  },
  {
    url: "https://partner.example.org/login",
    external: true,
    status: null,
    redirectChain: [],
    finalUrl: null,
    foundOn: ["qa-account"],
    ok: true,
    checkedWith: "skipped",
    error: "skipped: matches the dangerous-action list (login)",
  },
];

const findings = [
  finding("links", {
    ruleId: "links:broken-internal",
    severity: "serious",
    title: "Broken internal link",
    description: "A link on this site points to /qa/missing, which answers with 404 (Not Found).",
    recommendation: "Update the link to the right page, or restore/redirect the missing page.",
    url: u("/qa/missing"),
    pageId: "qa-broken-links",
    locator: 'role=link[name="Missing page"]',
    evidence: { value: 404 },
  }),
  finding("links", {
    ruleId: "links:broken-internal",
    severity: "serious",
    title: "Broken internal link",
    description: "A link on this site points to /qa/server-error, which answers with 500 (Internal Server Error).",
    recommendation: "Fix the server error on the target page, or remove the link until it works.",
    url: u("/qa/server-error"),
    pageId: "qa-broken-links",
    locator: 'role=link[name="Server error"]',
    evidence: { value: 500 },
  }),
  finding("links", {
    ruleId: "links:broken-external",
    severity: "moderate",
    title: "Broken external link",
    description: "The external link http://127.0.0.1:1/dead could not be reached (connection refused).",
    recommendation: "Replace the link with a working URL or remove it; external sites move and disappear over time.",
    url: "http://127.0.0.1:1/dead",
    pageId: "qa-broken-links",
    locator: 'role=link[name="Dead external"]',
    evidence: { snippet: "connect ECONNREFUSED 127.0.0.1:1" },
  }),
  finding("links", {
    ruleId: "links:redirect-chain",
    severity: "minor",
    title: "Redirect chain with 2 hops",
    description: "/qa/old redirects twice (301 → /qa/older, 302 → /qa/target) before reaching the page. Each hop adds a round trip.",
    recommendation: "Point the link straight at /qa/target and make /qa/old redirect there in a single 301.",
    url: u("/qa/old"),
    pageId: "qa-broken-links",
    locator: 'role=link[name="Old page"]',
    evidence: { snippet: `${u("/qa/old")} → 301\n${u("/qa/older")} → 302\n${u("/qa/target")} → 200` },
  }),
  finding("links", {
    ruleId: "links:https-downgrade",
    severity: "info",
    title: "Link uses http:// where https:// is available",
    description: "http://example.com/docs redirects to https://example.com/docs/.",
    recommendation: "Link to the https:// URL directly.",
    url: "http://example.com/docs",
    pageId: "qa",
  }),
];

const data: LinksData = {
  checkExternal: true,
  checked: links.filter((l) => l.checkedWith !== "skipped").length,
  broken: links.filter((l) => !l.ok).length,
  redirects: links.filter((l) => l.redirectChain.length > 0).length,
  links,
};

export const linksResult: ActionResult<LinksData> = result("links", findings, data, {
  metrics: [
    { label: "Links checked", value: data.checked },
    { label: "Broken", value: data.broken, tone: data.broken ? "bad" : "good" },
    { label: "Redirects", value: data.redirects, tone: "warn" },
  ],
});

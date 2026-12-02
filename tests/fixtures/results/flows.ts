// Phase 4 sample data: auth profiles, a flows result and the graph it merges into, flow tests,
// negative paths and fuzz, modelled on the fixture site's /qa/app/ section
// (tests/fixtures/site.ts). Shaped like the API responses the backend will serve.
import type { AuthProfileMeta } from "../../../src/lib/auth/types";
import type { FlowEdge, FlowState, FlowsData, FlowTestsData, FuzzData, NegativePathsData, SavedFlow } from "../../../src/lib/actions/results";
import { buildSiteGraph, type GraphEdge, type GraphNode, type SiteGraph } from "../../../src/lib/map/graph";
import type { GeneratedTest, Step, StepResult, TestRecord } from "../../../src/lib/steps/types";
import { SAMPLE_ORIGIN, SAMPLE_RUN_ID, fakeId, finding, result, testCounts, u } from "./common";

// ---------- auth profiles (GET /api/auth-profiles) ----------

export const sampleAuthProfiles: AuthProfileMeta[] = [
  {
    name: "qa-demo",
    createdAt: "2026-12-01T09:12:00.000Z",
    source: "imported",
    origins: [SAMPLE_ORIGIN],
    cookieCount: 1,
    check: { url: u("/qa/app/dashboard"), loggedOutUrlContains: "/qa/app/login" },
  },
  {
    name: "staging-admin",
    createdAt: "2026-11-28T15:40:00.000Z",
    source: "recorded",
    origins: ["https://staging.example.com", "https://auth.example.com"],
    cookieCount: 7,
  },
];

// ---------- pages and states ----------

export const APP_PAGES = {
  "qa-app-dashboard": { url: u("/qa/app/dashboard"), title: "Dashboard" },
  "qa-app-shop": { url: u("/qa/app/shop"), title: "Shop" },
  "qa-app-search": { url: u("/qa/app/search"), title: "Search" },
  "qa-app-checkout": { url: u("/qa/app/checkout"), title: "Checkout" },
  "qa-app-echo": { url: u("/qa/app/echo"), title: "Echo" },
} as const;

const HELP = "qa-app-dashboard~3f9a1c";
const ACTIVITY = "qa-app-dashboard~b72e05";
const RESULTS = "qa-app-search~c41d88";

const states: FlowState[] = [
  ...Object.entries(APP_PAGES).map(([id, p]) => ({ id, kind: "page" as const, url: p.url, title: p.title, domSignature: fakeId(id).slice(0, 8), screenshot: `screenshots/${id}.png` })),
  { id: HELP, kind: "modal", url: APP_PAGES["qa-app-dashboard"].url, title: "Help (dialog)", domSignature: "3f9a1c02", screenshot: `actions/flows/states/${HELP}.png` },
  { id: ACTIVITY, kind: "state", url: APP_PAGES["qa-app-dashboard"].url, title: "Dashboard · Activity tab", domSignature: "b72e0517" },
  { id: RESULTS, kind: "state", url: APP_PAGES["qa-app-search"].url, title: "Search results", domSignature: "c41d8890" },
];

const edge = (e: Partial<FlowEdge> & Pick<FlowEdge, "from" | "to" | "label" | "locator">): FlowEdge => ({
  id: fakeId("flow", e.from, e.locator),
  kind: "click",
  status: "explored",
  urlChanged: false,
  modalOpened: false,
  domChanged: false,
  network: [],
  ...e,
});

const flowEdges: FlowEdge[] = [
  edge({ from: "qa-app-dashboard", to: HELP, label: "Open help", locator: 'role=button[name="Open help"]', modalOpened: true, domChanged: true }),
  edge({ from: "qa-app-dashboard", to: ACTIVITY, label: "Activity", locator: 'role=tab[name="Activity"]', domChanged: true }),
  edge({
    from: "qa-app-dashboard",
    to: null,
    label: "Sign out",
    locator: 'role=link[name="Sign out"]',
    status: "skipped-dangerous",
    note: "Label matches the dangerous-action term “sign out”.",
  }),
  edge({ from: HELP, to: "qa-app-dashboard", label: "Close", locator: 'role=button[name="Close"]', domChanged: true }),
  edge({ from: ACTIVITY, to: null, label: "Load more", locator: 'role=button[name="Load more"]', status: "skipped-limit", note: "maxDepth (2) reached." }),
  edge({
    from: "qa-app-shop",
    to: "qa-app-shop",
    label: "Add to cart",
    locator: 'role=button[name="Add to cart"]',
    network: [{ method: "POST", url: u("/qa/app/api/cart"), status: null, blocked: true }],
    note: "The POST was blocked: interactive actions are read-only on this host.",
  }),
  edge({
    from: "qa-app-checkout",
    to: null,
    kind: "submit",
    label: "Place order",
    locator: 'form#checkout >> role=button[name="Place order"]',
    status: "skipped-dangerous",
    note: "Label matches the dangerous-action term “order”.",
  }),
  edge({
    from: "qa-app-search",
    to: RESULTS,
    kind: "submit",
    label: "Search",
    locator: 'form#search >> role=button[name="Search"]',
    urlChanged: true,
    domChanged: true,
    network: [
      { method: "GET", url: u("/qa/app/search?q=qa-explorer"), status: 200 },
      { method: "GET", url: u("/qa/app/api/suggest?q=[redacted]"), status: 200 },
    ],
  }),
];

export const flowsResult = result<FlowsData>(
  "flows",
  [
    finding("flows", {
      ruleId: "flows:skipped-dangerous",
      severity: "info",
      title: "2 actions skipped as dangerous",
      description: "“Sign out” on /qa/app/dashboard and “Place order” on /qa/app/checkout match the dangerous-action list and were not clicked.",
      recommendation: "Nothing to fix. Test these actions by hand or on a staging host.",
      url: APP_PAGES["qa-app-dashboard"].url,
      pageId: "qa-app-dashboard",
    }),
  ],
  {
    mode: "read-only",
    identity: { profile: "qa-demo" },
    states,
    edges: flowEdges,
    stats: { states: states.length, explored: 5, skippedDangerous: 2, skippedLimit: 1, failed: 0, blockedRequests: 1, mutatingRequestsSent: 0 },
  },
  { metrics: [{ label: "States", value: states.length }, { label: "Skipped (dangerous)", value: 2, tone: "warn" }] }
);

// ---------- the merged site graph (GET /api/runs/<id>/graph after flows) ----------

const base = buildSiteGraph({
  runId: SAMPLE_RUN_ID,
  seedUrl: APP_PAGES["qa-app-dashboard"].url,
  pages: [
    { id: "qa-app-dashboard", ...APP_PAGES["qa-app-dashboard"], status: 200, depth: 0, discoveredFrom: null, links: [APP_PAGES["qa-app-shop"].url, APP_PAGES["qa-app-search"].url] },
    { id: "qa-app-shop", ...APP_PAGES["qa-app-shop"], status: 200, depth: 1, discoveredFrom: "qa-app-dashboard", links: [APP_PAGES["qa-app-dashboard"].url, APP_PAGES["qa-app-search"].url, APP_PAGES["qa-app-checkout"].url] },
    { id: "qa-app-search", ...APP_PAGES["qa-app-search"], status: 200, depth: 1, discoveredFrom: "qa-app-dashboard", links: [APP_PAGES["qa-app-dashboard"].url, APP_PAGES["qa-app-shop"].url] },
    { id: "qa-app-checkout", ...APP_PAGES["qa-app-checkout"], status: 200, depth: 2, discoveredFrom: "qa-app-shop", links: [APP_PAGES["qa-app-dashboard"].url] },
    { id: "qa-app-echo", ...APP_PAGES["qa-app-echo"], status: 200, depth: 2, discoveredFrom: "qa-app-search", links: [] },
  ],
});
// The search page links to echo through its form only; draw it as a discovery edge.
base.edges.push({ id: "qa-app-search->qa-app-echo", from: "qa-app-search", to: "qa-app-echo", kind: "link", tree: true, global: false });

const stateNode = (s: FlowState, parent: GraphNode): GraphNode => ({
  ...parent,
  id: s.id,
  kind: s.kind,
  title: s.title,
  depth: parent.depth + 1,
  discoveredFrom: parent.id,
  foundVia: ["flows"],
  screenshot: s.screenshot ?? null,
  forms: [],
  looseFields: [],
  elements: [],
});

const byId = new Map(base.nodes.map((n) => [n.id, n]));
const graphNodes: GraphNode[] = [
  ...base.nodes,
  stateNode(states.find((s) => s.id === HELP)!, byId.get("qa-app-dashboard")!),
  stateNode(states.find((s) => s.id === ACTIVITY)!, byId.get("qa-app-dashboard")!),
  stateNode(states.find((s) => s.id === RESULTS)!, byId.get("qa-app-search")!),
];
const graphEdges: GraphEdge[] = [
  ...base.edges,
  ...flowEdges.map((e) => ({
    id: e.id,
    from: e.from,
    // Skipped edges have no target. One is written with an empty target and one pointing back
    // at its source, so the map handles both shapes the backend might produce.
    to: e.to ?? (e.label === "Place order" ? e.from : ""),
    kind: e.kind,
    action: { label: e.label, locator: e.locator, ...(e.kind === "submit" && e.status === "explored" ? { input: { "#q": "qa-explorer" } } : {}) },
    result: { urlChanged: e.urlChanged, modalOpened: e.modalOpened, domChanged: e.domChanged, network: e.network },
    status: e.status,
    tree: false,
    global: false,
  })),
];

export const sampleFlowGraph: SiteGraph = {
  ...base,
  nodes: graphNodes,
  edges: graphEdges,
  stats: { ...base.stats, pages: graphNodes.length, edges: graphEdges.length },
};

// ---------- flow tests ----------

const flowSteps: Record<string, Step[]> = {
  help: [
    { op: "goto", url: APP_PAGES["qa-app-dashboard"].url },
    { op: "click", locator: 'role=button[name="Open help"]' },
    { op: "expectVisible", locator: '[role="dialog"], [aria-modal="true"]' },
  ],
  activity: [
    { op: "goto", url: APP_PAGES["qa-app-dashboard"].url },
    { op: "click", locator: 'role=tab[name="Activity"]' },
    { op: "expectVisible", locator: "text=Activity panel" },
  ],
  checkout: [
    { op: "goto", url: APP_PAGES["qa-app-dashboard"].url },
    { op: "click", locator: 'a[href="/qa/app/shop"]' },
    { op: "expectUrl", template: "/qa/app/shop" },
    { op: "click", locator: 'role=link[name="Checkout"]' },
    { op: "expectUrl", template: "/qa/app/checkout" },
  ],
};

const flows: SavedFlow[] = [
  { id: "auto-help", name: "Dashboard → Help (dialog)", host: "127.0.0.1", startUrl: APP_PAGES["qa-app-dashboard"].url, steps: flowSteps.help, createdAt: "2026-12-01T09:33:00.000Z", source: "auto" },
  { id: "auto-activity", name: "Dashboard → Activity tab", host: "127.0.0.1", startUrl: APP_PAGES["qa-app-dashboard"].url, steps: flowSteps.activity, createdAt: "2026-12-01T09:33:00.000Z", source: "auto" },
  { id: "saved-checkout", name: "Reach checkout", host: "127.0.0.1", startUrl: APP_PAGES["qa-app-dashboard"].url, steps: flowSteps.checkout, createdAt: "2026-11-30T17:05:00.000Z", source: "saved" },
];

function stepTitle(s: Step): string {
  switch (s.op) {
    case "goto":
      return `Open ${s.url.replace(SAMPLE_ORIGIN, "")}`;
    case "click":
      return `Click ${s.locator}`;
    case "expectVisible":
      return `${s.locator} is visible`;
    case "expectUrl":
      return `URL matches ${s.template}`;
    default:
      return s.op;
  }
}

function record(actionId: string, test: GeneratedTest, failAt?: { index: number; error: string }): TestRecord {
  const steps: StepResult[] = test.steps.map((s, index) => ({
    index,
    op: s.op,
    title: stepTitle(s),
    status: failAt ? (index < failAt.index ? "passed" : index === failAt.index ? "failed" : "skipped") : "passed",
    error: failAt?.index === index ? failAt.error : undefined,
    durationMs: s.op === "goto" ? 380 : 40,
  }));
  return {
    id: test.id,
    actionId,
    title: test.title,
    pageId: test.pageId,
    pageUrl: test.pageUrl,
    status: failAt ? "failed" : "passed",
    durationMs: steps.reduce((a, s) => a + s.durationMs, 0),
    steps,
    error: failAt?.error,
    screenshot: failAt ? `actions/${actionId}/failures/${test.id}.png` : undefined,
  };
}

const flowTests: GeneratedTest[] = flows.map((f) => ({
  id: fakeId("flow-tests", f.id),
  actionId: "flow-tests",
  title: `Flow: ${f.name}`,
  pageId: "qa-app-dashboard",
  pageUrl: f.startUrl,
  tags: ["flow", f.source],
  steps: f.steps,
}));
const flowRecords = [
  record("flow-tests", flowTests[0]),
  record("flow-tests", flowTests[1]),
  record("flow-tests", flowTests[2], { index: 3, error: 'Timed out after 5000ms waiting for role=link[name="Checkout"] to be visible' }),
];

export const flowTestsResult = result<FlowTestsData>(
  "flow-tests",
  [
    finding("flow-tests", {
      ruleId: "flow-tests:flow-failed",
      severity: "serious",
      title: "Flow “Reach checkout” fails",
      description: "Step 4 (click the Checkout link) timed out. The saved flow no longer replays.",
      recommendation: "Check that the Checkout link is still visible on /qa/app/shop, or save the flow again from the map.",
      url: APP_PAGES["qa-app-shop"].url,
      pageId: "qa-app-shop",
      flowId: "saved-checkout",
      locator: 'role=link[name="Checkout"]',
    }),
  ],
  { flows, tests: flowTests, records: flowRecords },
  { metrics: [{ label: "Flows", value: flows.length }], tests: testCounts(flowRecords) }
);

// ---------- negative paths ----------

const scenarios: NegativePathsData["scenarios"] = [
  { id: "np-help-back", flowId: "auto-help", kind: "back", passed: true },
  { id: "np-help-reload", flowId: "auto-help", kind: "reload", passed: true, note: "The dialog closes on reload; the dashboard renders." },
  { id: "np-activity-double", flowId: "auto-activity", kind: "double-submit", passed: true, note: "No requests sent by either click." },
  { id: "np-activity-expired", flowId: "auto-activity", kind: "expired-session", passed: true, note: "Redirected to /qa/app/login." },
  {
    id: "np-checkout-expired",
    flowId: "saved-checkout",
    kind: "expired-session",
    passed: false,
    note: "After clearing cookies, /qa/app/shop answered 500 instead of redirecting to the login page.",
  },
];
const npTests: GeneratedTest[] = scenarios.map((s) => ({
  id: fakeId("negative-paths", s.id),
  actionId: "negative-paths",
  title: `${s.kind}: ${flows.find((f) => f.id === s.flowId)?.name}`,
  pageUrl: APP_PAGES["qa-app-dashboard"].url,
  tags: ["negative-paths", s.kind],
  steps: [...flows.find((f) => f.id === s.flowId)!.steps, s.kind === "expired-session" ? { op: "clearCookies" } : s.kind === "back" ? { op: "back" } : { op: "reload" }],
}));
const npRecords = npTests.map((t, i) => (scenarios[i].passed ? record("negative-paths", t) : record("negative-paths", t, { index: t.steps.length - 1, error: scenarios[i].note! })));

export const negativePathsResult = result<NegativePathsData>(
  "negative-paths",
  [
    finding("negative-paths", {
      ruleId: "negative-paths:expired-session-error",
      severity: "moderate",
      title: "Expired session shows an error page",
      description: "When the session cookie is cleared mid-flow, /qa/app/shop answers 500 instead of sending the visitor to the login page.",
      recommendation: "Redirect unauthenticated requests to the login page (302) and keep the original URL as a return target.",
      url: APP_PAGES["qa-app-shop"].url,
      pageId: "qa-app-shop",
      flowId: "saved-checkout",
    }),
  ],
  { scenarios, tests: npTests, records: npRecords },
  { metrics: [{ label: "Scenarios", value: scenarios.length }], tests: testCounts(npRecords) }
);

// ---------- fuzz ----------

export const fuzzResult = result<FuzzData>(
  "fuzz",
  [
    finding("fuzz", {
      ruleId: "fuzz:unescaped-output",
      severity: "serious",
      title: "Input is rendered as live HTML",
      description: "The marker <b>qa-fuzz</b> typed into “Echo” came back as a real <b> element on /qa/app/echo. The page reflects input without escaping it, which allows cross-site scripting.",
      recommendation: "Escape user input before inserting it into the page (or use textContent instead of innerHTML).",
      url: APP_PAGES["qa-app-echo"].url,
      pageId: "qa-app-echo",
      locator: "#e",
      evidence: { snippet: '<p id="echoed">You said: <b>qa-fuzz</b></p>' },
    }),
    finding("fuzz", {
      ruleId: "fuzz:layout-overflow",
      severity: "minor",
      title: "Long input overflows its container",
      description: "A 5,000-character string in “Search” is echoed on one line and widens the page by 2,140px.",
      recommendation: "Let long words wrap (overflow-wrap: anywhere) where user input is displayed.",
      url: APP_PAGES["qa-app-search"].url,
      pageId: "qa-app-search",
      locator: "#q",
    }),
  ],
  {
    mode: "read-only",
    fields: [
      { pageId: "qa-app-search", url: APP_PAGES["qa-app-search"].url, formId: "search", field: "Search", payloads: 9, problems: 1 },
      { pageId: "qa-app-search", url: APP_PAGES["qa-app-search"].url, formId: "echo", field: "Echo", payloads: 9, problems: 1 },
      { pageId: "qa-app-checkout", url: APP_PAGES["qa-app-checkout"].url, formId: "checkout", field: "Address", payloads: 9, problems: 0 },
    ],
    tests: [],
    records: [],
  },
  { metrics: [{ label: "Fields", value: 3 }, { label: "Problems", value: 2, tone: "bad" }] }
);

/** Catalog entries for the Phase 4 actions (merged into sampleCatalog). */
export const phase4Catalog = [
  { id: "flows", label: "Capture flows (state graph)", description: "Clicks buttons, tabs and links on each page to find modals, UI states and pages reached only by clicking. Dangerous actions are skipped.", category: "Mapping", kind: "site", risk: "interactive", dependsOn: ["discover", "extract"], runsAfter: [], defaultOptions: { maxStates: 40, maxActionsPerState: 15, maxDepth: 2 }, available: true, unavailableReason: null },
  { id: "flow-tests", label: "Flow tests", description: "Replays click paths from the flows graph and your saved flows as tests.", category: "Functional", kind: "site", risk: "interactive", dependsOn: ["flows"], runsAfter: [], defaultOptions: {}, available: true, unavailableReason: null },
  { id: "negative-paths", label: "Negative paths", description: "Back, reload, double-click and expired session in the middle of each flow.", category: "Robustness", kind: "site", risk: "interactive", dependsOn: ["flows"], runsAfter: [], defaultOptions: {}, available: true, unavailableReason: null },
  { id: "fuzz", label: "Fuzzing", description: "Types long, unicode and HTML-marker payloads into text fields; flags 5xx, JS errors, unescaped output and broken layout.", category: "Robustness", kind: "site", risk: "interactive", dependsOn: ["extract"], runsAfter: [], defaultOptions: { maxFields: 20 }, available: true, unavailableReason: null },
];

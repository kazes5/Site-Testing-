import type { Page, Response } from "playwright";
import { CHECKED_HEADERS, evaluatePage, gradeHeaders, HeaderViolation, parseSetCookie, RULE_TEXT } from "../../checks/headers";
import { redactUrl } from "../../safety/redact";
import type { HeaderCheckPage, HeadersData } from "../results";
import type { ActionDefinition, Severity } from "../types";

const MAX_PAGES_IN_EVIDENCE = 10;

function mainDocumentListener(page: Page, onResponse: (r: Response) => void): () => void {
  const handler = (r: Response) => {
    try {
      const req = r.request();
      if (!req.isNavigationRequest() || r.frame() !== page.mainFrame()) return;
      if (r.status() >= 300 && r.status() < 400) return; // keep the final document, not the redirect hops
      onResponse(r);
    } catch {
      /* frame detached */
    }
  };
  page.on("response", handler);
  return () => page.off("response", handler);
}

export const headersAction: ActionDefinition<Record<string, never>, HeadersData> = {
  id: "headers",
  label: "Headers & cookies",
  description:
    "Reads each page's response headers during the crawl: HTTPS, HSTS, Content-Security-Policy (present and not trivially weak), X-Frame-Options / frame-ancestors, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, and the Secure / HttpOnly / SameSite flags of cookies (names only, never values).",
  category: "Security",
  kind: "page-collector",
  risk: "passive",
  dependsOn: ["discover"],
  defaultOptions: {},

  collector(ctx) {
    const pages: HeaderCheckPage[] = [];
    const listeners = new Map<string, { detach(): void; response: Response | null }>();

    return {
      async beforeNavigate(page, pc) {
        const entry = { detach: () => undefined as void, response: null as Response | null };
        entry.detach = mainDocumentListener(page, (r) => {
          entry.response = r;
        });
        listeners.set(pc.pageId, entry);
      },

      async afterLoad(_page, pc) {
        const entry = listeners.get(pc.pageId);
        listeners.delete(pc.pageId);
        if (!entry) return;
        entry.detach();
        const res = entry.response;
        if (!res) {
          ctx.log("warn", `No main-document response captured for ${redactUrl(pc.url)}`);
          return;
        }
        const all = await res.headersArray();
        const headers: Record<string, string | null> = {};
        for (const name of CHECKED_HEADERS) {
          const values = all.filter((h) => h.name.toLowerCase() === name).map((h) => h.value);
          headers[name] = values.length ? values.join(", ") : null;
        }
        const cookies = all
          .filter((h) => h.name.toLowerCase() === "set-cookie")
          .flatMap((h) => h.value.split("\n")) // some stacks fold several cookies into one value
          .map(parseSetCookie)
          .filter((c): c is NonNullable<typeof c> => !!c);
        const https = res.url().startsWith("https:");
        pages.push({ pageId: pc.pageId, url: redactUrl(res.url()), https, headers, cookies, grades: gradeHeaders({ https, headers }) });
      },

      finalize() {
        for (const l of listeners.values()) l.detach();
        listeners.clear();

        // Group each rule (and, for cookie rules, each cookie name) across pages.
        const groups = new Map<string, { v: HeaderViolation; pages: HeaderCheckPage[]; severity: Severity }>();
        const rank: Record<Severity, number> = { critical: 4, serious: 3, moderate: 2, minor: 1, info: 0 };
        for (const page of pages) {
          for (const v of evaluatePage(page)) {
            const key = `${v.ruleId}|${v.cookie ?? ""}`;
            const g = groups.get(key);
            if (!g) groups.set(key, { v, pages: [page], severity: v.severity });
            else {
              g.pages.push(page);
              if (rank[v.severity] > rank[g.severity]) g.severity = v.severity;
            }
          }
        }

        for (const { v, pages: hit, severity } of groups.values()) {
          const text = RULE_TEXT[v.ruleId];
          const list = hit.slice(0, MAX_PAGES_IN_EVIDENCE).map((p) => p.url);
          const more = hit.length - list.length;
          const cookieNote = v.cookie ? ` Cookie: "${v.cookie}".` : "";
          const detail = v.detail ? ` ${v.detail}.` : "";
          ctx.finding({
            ruleId: v.ruleId,
            severity,
            title: v.cookie ? `${text.title}: ${v.cookie}` : text.title,
            description: `${text.description}${cookieNote}${detail} Affects ${hit.length} of ${pages.length} page(s).`,
            recommendation: text.recommendation,
            url: hit[0].url,
            pageId: hit[0].pageId,
            ...(v.cookie ? { locator: `cookie:${v.cookie}` } : {}),
            occurrences: hit.length,
            evidence: {
              snippet: `${v.ruleId === "headers:weak-csp" ? `content-security-policy: ${hit[0].headers["content-security-policy"]}\n` : ""}Pages: ${list.join(", ")}${more > 0 ? ` (+${more} more)` : ""}`,
            },
          });
        }
        return { pages };
      },
    };
  },

  summarize: (d) => {
    const total = d.pages.length;
    const count = (pred: (p: HeaderCheckPage) => boolean) => d.pages.filter(pred).length;
    const https = count((p) => p.https);
    const csp = count((p) => !!p.headers["content-security-policy"]);
    const cookies = new Map<string, boolean>();
    for (const p of d.pages) for (const c of p.cookies) cookies.set(c.name, (cookies.get(c.name) ?? true) && c.httpOnly && !!c.sameSite && (c.secure || !p.https));
    const badCookies = Array.from(cookies.values()).filter((ok) => !ok).length;
    const passing = count((p) => evaluatePage(p).length === 0);
    return {
      score: total ? Math.round((passing / total) * 100) : undefined,
      metrics: [
        { label: "Pages checked", value: total },
        { label: "HTTPS", value: `${https}/${total}`, tone: https === total ? "good" : "bad" },
        { label: "With CSP", value: `${csp}/${total}`, tone: csp === total ? "good" : "warn" },
        { label: "Cookies with weak flags", value: `${badCookies}/${cookies.size}`, tone: badCookies ? "warn" : "good" },
      ],
    };
  },
};

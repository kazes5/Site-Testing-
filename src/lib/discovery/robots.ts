// Minimal robots.txt support (RFC 9309): Sitemap lines, user-agent groups, Allow/Disallow
// with "*" wildcards and "$" anchors, longest match wins, Allow wins ties.

export interface RobotsRule {
  allow: boolean;
  path: string;
}

export interface RobotsGroup {
  agents: string[]; // lower-cased
  rules: RobotsRule[];
}

export interface RobotsRules {
  sitemaps: string[];
  groups: RobotsGroup[];
}

export const ROBOTS_AGENT = "siteexplorer";

export function parseRobots(text: string): RobotsRules {
  const sitemaps: string[] = [];
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let lastWasAgent = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (key === "sitemap") {
      if (value) sitemaps.push(value);
      continue;
    }
    if (key === "user-agent") {
      // Consecutive user-agent lines share one group.
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if ((key === "allow" || key === "disallow") && current) {
      // "Disallow:" with an empty value means "allow everything" — no rule needed.
      if (value) current.rules.push({ allow: key === "allow", path: value });
    }
  }
  return { sitemaps, groups };
}

function ruleRegex(path: string): RegExp {
  const anchored = path.endsWith("$");
  const body = (anchored ? path.slice(0, -1) : path)
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp("^" + body + (anchored ? "$" : ""));
}

function groupFor(rules: RobotsRules, agent: string): RobotsGroup | null {
  const a = agent.toLowerCase();
  return (
    rules.groups.find((g) => g.agents.some((x) => x !== "*" && a.includes(x))) ??
    rules.groups.find((g) => g.agents.includes("*")) ??
    null
  );
}

/** pathAndQuery: e.g. "/private/page?x=1". */
export function isAllowedByRobots(rules: RobotsRules, pathAndQuery: string, agent = ROBOTS_AGENT): boolean {
  const group = groupFor(rules, agent);
  if (!group) return true;
  let best: RobotsRule | null = null;
  for (const rule of group.rules) {
    if (!ruleRegex(rule.path).test(pathAndQuery)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
  }
  return best ? best.allow : true;
}

export function countDisallowRules(rules: RobotsRules, agent = ROBOTS_AGENT): number {
  return groupFor(rules, agent)?.rules.filter((r) => !r.allow).length ?? 0;
}

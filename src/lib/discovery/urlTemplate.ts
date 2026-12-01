// Collapses ID-like path segments so /product/123 and /product/456 count as one page
// type ("/product/:id"). The crawler samples a few pages per template instead of crawling
// thousands of near-identical pages. Deliberately conservative: only segments that are
// clearly identifiers are collapsed, never ordinary words or slugs.

const RULES: [RegExp, string][] = [
  [/^\d+$/, ":id"],
  [/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, ":uuid"],
  [/^\d{4}-\d{2}-\d{2}$/, ":date"],
  [/^(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{12,}$/i, ":hash"],
  [/^(?=.*\d)(?=.*[a-z])(?=.*[A-Z])[A-Za-z0-9_-]{20,}$/, ":token"],
];

export function templateSegment(segment: string): string {
  for (const [re, name] of RULES) if (re.test(segment)) return name;
  return segment;
}

/** Path-only template, e.g. "https://x.com/product/123?ref=a" → "/product/:id". */
export function urlTemplate(url: string): string {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return url;
  }
  const segments = pathname.split("/").map((s) => (s ? templateSegment(s) : s));
  const out = segments.join("/") || "/";
  return out.length > 1 && out.endsWith("/") ? out.slice(0, -1) : out;
}

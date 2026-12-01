import zlib from "zlib";

export interface FetchResult {
  status: number;
  body: Buffer;
  contentType: string;
}
export type Fetcher = (url: string) => Promise<FetchResult>;

export interface ParsedSitemap {
  kind: "urlset" | "index" | "unknown";
  locs: string[];
}

function decodeXml(s: string): string {
  return s
    .replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

export function parseSitemap(xml: string): ParsedSitemap {
  const kind = /<sitemapindex[\s>]/i.test(xml) ? "index" : /<urlset[\s>]/i.test(xml) ? "urlset" : "unknown";
  const locs: string[] = [];
  const re = /<loc>\s*([\s\S]*?)\s*<\/loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const loc = decodeXml(m[1]);
    if (loc) locs.push(loc);
  }
  return { kind, locs };
}

function bodyText(res: FetchResult, url: string): string {
  const gz = res.body.length > 2 && res.body[0] === 0x1f && res.body[1] === 0x8b;
  if (gz || /\.gz($|\?)/i.test(url)) {
    try {
      return zlib.gunzipSync(res.body).toString("utf-8");
    } catch {
      /* not actually gzipped (servers often transparently decompress) */
    }
  }
  return res.body.toString("utf-8");
}

export interface SitemapFileInfo {
  url: string;
  status: number;
  kind: ParsedSitemap["kind"] | "error";
  count: number;
  error?: string;
}

export interface SitemapDiscovery {
  urls: string[];
  files: SitemapFileInfo[];
  truncated: boolean;
}

/**
 * Fetches the given sitemap URLs, following sitemap indexes (breadth-first) up to the
 * file and URL caps so a huge site can't stall discovery.
 */
export async function collectSitemapUrls(
  startUrls: string[],
  fetcher: Fetcher,
  opts: { maxFiles?: number; maxUrls?: number } = {}
): Promise<SitemapDiscovery> {
  const maxFiles = opts.maxFiles ?? 10;
  const maxUrls = opts.maxUrls ?? 2000;
  const queue = Array.from(new Set(startUrls));
  const seenFiles = new Set<string>();
  const urls = new Set<string>();
  const files: SitemapFileInfo[] = [];
  let truncated = false;

  while (queue.length > 0) {
    const url = queue.shift()!;
    if (seenFiles.has(url)) continue;
    if (seenFiles.size >= maxFiles) {
      truncated = true;
      break;
    }
    seenFiles.add(url);
    try {
      const res = await fetcher(url);
      if (res.status >= 400) {
        files.push({ url, status: res.status, kind: "error", count: 0 });
        continue;
      }
      const parsed = parseSitemap(bodyText(res, url));
      files.push({ url, status: res.status, kind: parsed.kind, count: parsed.locs.length });
      if (parsed.kind === "index") {
        queue.push(...parsed.locs);
      } else {
        for (const loc of parsed.locs) {
          if (urls.size >= maxUrls) {
            truncated = true;
            break;
          }
          urls.add(loc);
        }
      }
    } catch (err) {
      files.push({ url, status: 0, kind: "error", count: 0, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { urls: Array.from(urls), files, truncated };
}

"use client";

import { useMemo } from "react";
import type { HeaderCheckPage, HeaderGrade, HeadersData } from "@/lib/actions/results";
import { Stat, StateEmpty, TableScroll, NewTab } from "./common";
import { pathOf } from "./types";

const KNOWN = [
  "strict-transport-security",
  "content-security-policy",
  "x-frame-options",
  "x-content-type-options",
  "referrer-policy",
  "permissions-policy",
];

const SHORT: Record<string, string> = {
  "strict-transport-security": "HSTS",
  "content-security-policy": "CSP",
  "x-frame-options": "X-Frame-Options",
  "x-content-type-options": "X-Content-Type-Options",
  "referrer-policy": "Referrer-Policy",
  "permissions-policy": "Permissions-Policy",
};

export type HeaderVerdict = { state: "ok" | "missing" | "weak" | "na"; note?: string };

/**
 * Display-only grading of one header value. The action's findings are authoritative; this
 * just decides ✓ / ✗ / weak for the matrix.
 */
export function gradeHeader(name: string, value: string | null, page: Pick<HeaderCheckPage, "https" | "headers">): HeaderVerdict {
  const v = value?.trim() ?? null;
  if (name === "strict-transport-security" && !page.https) return { state: "na", note: "only applies to https pages" };
  if (name === "x-frame-options" && !v) {
    const csp = page.headers["content-security-policy"] ?? "";
    if (/frame-ancestors/i.test(csp)) return { state: "ok", note: "covered by CSP frame-ancestors" };
  }
  if (!v) return { state: "missing", note: "not set" };
  const lower = v.toLowerCase();
  switch (name) {
    case "content-security-policy":
      if (/'unsafe-inline'|'unsafe-eval'/.test(lower) || /(^|[\s;])\*(?=[\s;]|$)/.test(lower)) return { state: "weak", note: "allows * or unsafe-inline/eval" };
      return { state: "ok" };
    case "strict-transport-security": {
      const m = /max-age\s*=\s*(\d+)/.exec(lower);
      if (!m || Number(m[1]) < 15552000) return { state: "weak", note: "max-age under 180 days" };
      return { state: "ok" };
    }
    case "x-frame-options":
      return lower === "deny" || lower === "sameorigin" ? { state: "ok" } : { state: "weak", note: `unexpected value “${v}”` };
    case "x-content-type-options":
      return lower === "nosniff" ? { state: "ok" } : { state: "weak", note: `should be “nosniff”` };
    case "referrer-policy":
      return lower.includes("unsafe-url") || lower.includes("no-referrer-when-downgrade") ? { state: "weak", note: "leaks full URLs" } : { state: "ok" };
    default:
      return { state: "ok" };
  }
}

const FROM_GRADE: Record<HeaderGrade, HeaderVerdict["state"]> = { ok: "ok", missing: "missing", weak: "weak", "n/a": "na" };

/**
 * The verdict shown for one header: the backend's grade (Phase 3, `page.grades`) when present,
 * else the display-only guess above. The guess still supplies the explanatory note when it
 * agrees with the grade.
 */
export function headerVerdict(name: string, page: HeaderCheckPage): HeaderVerdict {
  const guess = gradeHeader(name, page.headers[name] ?? null, page);
  const grade = page.grades?.[name];
  const state = grade ? FROM_GRADE[grade] : undefined;
  if (!state) return guess;
  return state === guess.state ? guess : { state };
}

const WORD: Record<HeaderVerdict["state"], string> = { ok: "present", missing: "missing", weak: "weak", na: "not applicable" };

function Cell({ name, page }: { name: string; page: HeaderCheckPage }) {
  const value = page.headers[name] ?? null;
  const g = headerVerdict(name, page);
  const title = [value ? `${name}: ${value}` : `${name}: not set`, g.note].filter(Boolean).join(" — ");
  return (
    <td className={`hdr ${g.state}`} title={title}>
      {g.state === "na" && <span aria-hidden>n/a</span>}
      <span className="visually-hidden">
        {WORD[g.state]}
        {g.note ? `, ${g.note}` : ""}
      </span>
    </td>
  );
}

function Flag({ ok, label, weak }: { ok: boolean; label: string; weak?: boolean }) {
  const state = ok ? (weak ? "weak" : "ok") : "missing";
  return (
    <td className={`hdr ${state}`} title={label}>
      <span className="visually-hidden">{label}</span>
    </td>
  );
}

/** Pages × checked security headers (✓ / ✗ / weak), plus every cookie with its flags. */
export function HeadersView({ data }: { data: HeadersData }) {
  const columns = useMemo(() => {
    const seen = new Set<string>();
    for (const p of data.pages) Object.keys(p.headers).forEach((h) => seen.add(h.toLowerCase()));
    return [...KNOWN.filter((h) => seen.has(h)), ...Array.from(seen).filter((h) => !KNOWN.includes(h)).sort()];
  }, [data.pages]);

  const cookies = useMemo(() => {
    const m = new Map<string, { name: string; secure: boolean; httpOnly: boolean; sameSite: string | null; pages: string[] }>();
    for (const p of data.pages) {
      for (const c of p.cookies) {
        const key = `${c.name}|${c.secure}|${c.httpOnly}|${c.sameSite ?? ""}`;
        if (!m.has(key)) m.set(key, { ...c, pages: [] });
        m.get(key)!.pages.push(p.url);
      }
    }
    return Array.from(m.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [data.pages]);

  if (data.pages.length === 0) return <StateEmpty>No pages were checked.</StateEmpty>;

  const fullyOk = data.pages.filter((p) => columns.every((h) => ["ok", "na"].includes(headerVerdict(h, p).state))).length;
  const https = data.pages.filter((p) => p.https).length;
  const badCookies = cookies.filter((c) => !c.httpOnly || !c.sameSite || (!c.secure && data.pages.some((p) => p.https))).length;

  return (
    <div className="rx-view">
      <div className="stat-row">
        <Stat label="Pages checked" value={data.pages.length} />
        <Stat label="Served over HTTPS" value={`${https}/${data.pages.length}`} tone={https === data.pages.length ? "good" : "bad"} />
        <Stat label="All headers OK" value={`${fullyOk}/${data.pages.length}`} tone={fullyOk === data.pages.length ? "good" : "warn"} />
        <Stat label="Cookies" value={cookies.length} />
        <Stat label="Cookies missing flags" value={badCookies} tone={badCookies ? "bad" : "good"} />
      </div>
      <p className="rx-legend mono-dim">
        <span className="hdr ok">present</span> <span className="hdr missing">missing</span> <span className="hdr weak">present but weak</span>{" "}
        <span className="hdr na">n/a</span> not applicable. Hover a cell for the value.
      </p>
      <TableScroll label="Security headers per page">
        <table className="header-matrix">
          <thead>
            <tr>
              <th scope="col">Page</th>
              <th scope="col">HTTPS</th>
              {columns.map((h) => (
                <th scope="col" key={h} title={h}>
                  {SHORT[h] ?? h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.pages.map((p) => (
              <tr key={p.pageId}>
                <th scope="row" className="mono break">
                  <a href={p.url} target="_blank" rel="noreferrer">
                    {pathOf(p.url)}
                    <NewTab />
                  </a>
                </th>
                <Flag ok={p.https} label={p.https ? "served over https" : "plain http"} />
                {columns.map((h) => (
                  <Cell key={h} name={h} page={p} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>

      <h3 className="sub-head">Cookies</h3>
      {cookies.length === 0 ? (
        <StateEmpty>No cookies were set by the checked pages.</StateEmpty>
      ) : (
        <TableScroll label="Cookies and their flags">
          <table className="header-matrix rx-cookie-table">
            <thead>
              <tr>
                <th scope="col">Cookie</th>
                <th scope="col">Secure</th>
                <th scope="col">HttpOnly</th>
                <th scope="col">SameSite</th>
                <th scope="col">Set on</th>
              </tr>
            </thead>
            <tbody>
              {cookies.map((c) => (
                <tr key={`${c.name}-${c.pages[0]}`}>
                  <th scope="row" className="mono">
                    {c.name}
                  </th>
                  <Flag ok={c.secure} label={c.secure ? "Secure" : "not Secure"} />
                  <Flag ok={c.httpOnly} label={c.httpOnly ? "HttpOnly" : "readable by scripts (no HttpOnly)"} />
                  <td className={`hdr ${!c.sameSite ? "missing" : c.sameSite.toLowerCase() === "none" ? "weak" : "ok"}`}>
                    {c.sameSite ?? <span className="visually-hidden">not set</span>}
                  </td>
                  <td className="mono-dim rx-left">{c.pages.map(pathOf).join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      <p className="mono-dim">Cookie values are never recorded.</p>
    </div>
  );
}

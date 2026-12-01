"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Top navigation. Marks the current section with aria-current="page" (styled in globals.css).
const LINKS = [
  { href: "/", label: "New run", match: (p: string) => p === "/" },
  { href: "/runs", label: "Runs", match: (p: string) => p === "/runs" || p.startsWith("/runs/") },
  // No prefetch: until /settings exists, Next keeps the 404 prefetch request open (never network-idle).
  { href: "/settings", label: "Settings", match: (p: string) => p.startsWith("/settings"), prefetch: false },
  { href: "/classic", label: "Classic flow", match: (p: string) => p.startsWith("/classic") },
];

export default function NavLinks() {
  const pathname = usePathname() ?? "/";
  return (
    <ul>
      {LINKS.map((l) => {
        const current = l.match(pathname);
        return (
          <li key={l.href}>
            <Link href={l.href} prefetch={"prefetch" in l ? l.prefetch : undefined} aria-current={current ? (pathname === l.href ? "page" : "location") : undefined}>
              {l.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

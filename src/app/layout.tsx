import "./globals.css";
import Link from "next/link";
import type { Viewport } from "next";
import NavLinks from "./nav-links";

export const metadata = {
  title: "Site Explorer",
  description: "Map a site, pick test actions, watch progress, get a detailed report.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f6f3" },
    { media: "(prefers-color-scheme: dark)", color: "#121417" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <header className="topnav">
          <Link href="/" className="brand">
            Site Explorer
          </Link>
          <nav aria-label="Main">
            <NavLinks />
          </nav>
        </header>
        <main id="main" tabIndex={-1}>
          {children}
        </main>
      </body>
    </html>
  );
}

import "./globals.css";
import Link from "next/link";
import type { Viewport } from "next";
import NavLinks from "./nav-links";
import ThemeToggle, { THEME_INIT_SCRIPT } from "./theme-toggle";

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
    // suppressHydrationWarning: the head script may set data-theme on <html> before React hydrates.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Applies the stored theme before first paint (no flash). See theme-toggle.tsx. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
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
          <ThemeToggle />
        </header>
        <main id="main" tabIndex={-1}>
          {children}
        </main>
      </body>
    </html>
  );
}

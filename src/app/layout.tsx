import "./globals.css";
import Link from "next/link";

export const metadata = {
  title: "Site Explorer",
  description: "Map a site, pick test actions, watch progress, get a detailed report.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="topnav">
          <Link href="/" className="brand">
            Site Explorer
          </Link>
          <nav>
            <Link href="/">New run</Link>
            <Link href="/runs">Runs</Link>
            <Link href="/classic">Classic flow</Link>
          </nav>
        </header>
        {children}
      </body>
    </html>
  );
}

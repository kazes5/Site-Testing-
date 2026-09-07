import "./globals.css";

export const metadata = {
  title: "Site Explorer",
  description: "Explore a site visually, generate a test plan, run Playwright tests.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

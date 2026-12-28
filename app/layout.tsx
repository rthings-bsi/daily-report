import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { ThemeProvider } from "@/components/ThemeProvider";

const plusJakarta = localFont({
  src: "./fonts/plus-jakarta-sans-latin-wght-normal.woff2",
  variable: "--font-jakarta",
  weight: "200 800",
  style: "normal",
  display: "swap",
  preload: true,
});

const robotoMono = localFont({
  src: "./fonts/roboto-mono-latin-wght-normal.woff2",
  variable: "--font-roboto-mono",
  weight: "100 700",
  style: "normal",
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: "SPINDO Warehouse | Daily Report System",
  description: "Advanced Warehouse Inventory Movement Reporting System for SPINDO",
  icons: {
    icon: "/icon.png",
  },
};

const themeInitScript = `
(function() {
  try {
    var saved = localStorage.getItem('spindo-neu-theme');
    var mode = (saved === 'dark' || saved === 'light')
      ? saved
      : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.dataset.theme = mode;
    if (mode === 'dark') document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
    var ui = localStorage.getItem('spindo-ui-style');
    document.documentElement.dataset.ui = (ui === 'flux') ? 'flux' : 'neu';
  } catch (e) {}
})();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="id"
      className={`${plusJakarta.variable} ${robotoMono.variable} antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body
        className="min-h-screen bg-[var(--neu-bg)] text-[var(--neu-text)] font-sans transition-colors duration-200 selection:bg-[var(--neu-accent-soft)] selection:text-[var(--neu-accent)]"
        suppressHydrationWarning
      >
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
